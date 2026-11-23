// Espace de travail d'un projet : la carte pour explorer, le panneau pour garder et comparer.
// Tous les calculs sont faits par l'API ; ce fichier affiche, enregistre et réagit.
"use strict";

const $ = (id) => document.getElementById(id);
const mouvementReduit = matchMedia("(prefers-reduced-motion: reduce)").matches;
const mobile = () => matchMedia("(max-width: 899px)").matches;
document.querySelectorAll(".panneau input, .panneau select, #partager, #recherche-texte").forEach((el) => { el.disabled = true; });

const etat = {
  projet: null,
  ville: null,
  types: new Set(),
  evaluations: new Map(), // id d'adresse → évaluation de l'API
  suggestions: null,
  selection: null,        // { genre: "adresse" | "suggestion" | "point", cle }
  apercu: null,           // point cliqué, pas encore gardé
  focus: null,            // lieu cliqué (restaurant, épicerie, local) et ses concurrents proches
  opportunites: null,     // mode projet : profil de l'activité, concurrents directs et suggestions du moteur
  version: 0,             // numéro de réglage : une réponse périmée est ignorée
};

/* ---------- Carte ---------- */

const carte = new maplibregl.Map({
  container: "carte", style: STYLE_FOND, center: [2.5, 46.6], zoom: 5,
  attributionControl: { compact: true },
  cooperativeGestures: mobile(),
});
carte.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
new ResizeObserver(() => carte.resize()).observe($("carte"));
const carteChargee = new Promise((ok) => carte.on("load", ok));
let marqueursAdresses = [], marqueursSuggestions = [];
let essais = []; // points cliqués : chacun garde son repère et sa note sur la carte
const bulle = new maplibregl.Popup({ closeButton: true, closeOnClick: false, maxWidth: "320px", offset: 18, anchor: "bottom", className: "bulle-eval" });
bulle.on("close", () => {
  if (mobile()) return; // Le résultat a seulement été déplacé dans le panneau.
  if (etat.selection?.genre === "point") effacerSelection();
  if (etat.focus && !mobile()) quitterFocus(); // sur téléphone la fiche vit dans le panneau : la bulle n'y sert pas
});

carte.on("load", () => {
  ajouterCouchesDonnees(carte);
  // Les carrés d'habitants et la carte des notes brouillent la première lecture : affichés seulement à la demande.
  appliquerFond();
  const info = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8 });
  carte.on("mouseenter", "concurrents", (e) => {
    carte.getCanvas().style.cursor = "pointer";
    const p = e.features[0].properties;
    const cuisines = JSON.parse(p.cuisines || "[]");
    info.setLngLat(e.features[0].geometry.coordinates)
      .setHTML(`<strong>${echapper(p.nom)}</strong><span>${echapper(LIBELLES_TYPES[p.amenity] || p.amenity)}${cuisines.length ? `, cuisine ${echapper(cuisines.map(nomCuisine).join(", "))}` : ""}</span>`)
      .addTo(carte);
  });
  carte.on("mouseleave", "concurrents", () => { carte.getCanvas().style.cursor = ""; info.remove(); });
  carte.on("mouseenter", "epiceries", (e) => {
    carte.getCanvas().style.cursor = "pointer";
    const p = e.features[0].properties;
    info.setLngLat(e.features[0].geometry.coordinates).setHTML(`<strong>${echapper(p.nom || "Épicerie")}</strong><span>Épicerie, supérette</span>`).addTo(carte);
  });
  carte.on("mouseleave", "epiceries", () => { carte.getCanvas().style.cursor = ""; info.remove(); });
  for (const couche of ["locaux", "voisins", "lieu"]) {
    carte.on("mouseenter", couche, () => { carte.getCanvas().style.cursor = "pointer"; });
    carte.on("mouseleave", couche, () => { carte.getCanvas().style.cursor = ""; });
  }
  carte.on("click", (e) => {
    if (!etat.ville) return;
    // Un lieu (restaurant, café, épicerie, local libre) montre ses concurrents ; le recliquer, ou cliquer à côté, réaffiche tout.
    const lieu = lieuSous(e.point);
    if (lieu) {
      if (etat.focus && lieu.donnee === etat.focus.lieu.donnee) toutReafficher();
      else focusLieu(lieu);
      return;
    }
    if (etat.focus) { toutReafficher(); return; }
    inspecter(e.lngLat.lat, e.lngLat.lng);
  });
});

function cercle(lat, lon, rayon) {
  const dLat = rayon / 111320, dLon = rayon / (111320 * Math.cos((lat * Math.PI) / 180));
  const anneau = Array.from({ length: 65 }, (_, i) => {
    const a = (i / 64) * 2 * Math.PI;
    return [lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)];
  });
  return { type: "Feature", geometry: { type: "Polygon", coordinates: [anneau] }, properties: {} };
}

let zoneCourante = null;
function dessinerZone(ev) {
  const z = zoneCourante = ev ? { lat: ev.lat, lon: ev.lon } : null;
  // Carte pas encore prête (adresse venue de l'accueil) : on dessine dès qu'elle l'est, si la sélection n'a pas changé.
  if (!carte.getSource("cellule")) { carteChargee.then(() => { if (zoneCourante === z) dessinerZone(ev); }); return; }
  // Le cercle de 300 m est la zone dont parlent les chiffres (commerces, arrêts) : c'est lui qu'on montre.
  // En mode projet, la cellule de Voronoï : les habitants pour qui ce lieu serait le plus proche de son activité.
  source(carte, "cellule", !ev ? vide : modeProjet() && ev.cellule?.coordinates?.length
    ? { type: "Feature", geometry: ev.cellule, properties: {} } : cercle(ev.lat, ev.lon, 300));
  source(carte, "capture", vide);
  dessinerZoneConcurrence();
}
// Zone des concurrents autour du point affiché, et les concurrents qu'elle compte.
function dessinerZoneConcurrence() {
  if (etat.focus) { rafraichirFocus(); return; }
  if (!carte.getSource("zone")) return;
  const z = zoneCourante;
  source(carte, "zone", z ? cercle(z.lat, z.lon, zoneConcurrence()) : vide);
  source(carte, "comptes", z ? { type: "FeatureCollection", features: concurrentsAutour(z.lat, z.lon).map((c) => ({
    type: "Feature", geometry: { type: "Point", coordinates: [c.lon, c.lat] }, properties: {} })) } : vide);
}

function centrer(lat, lon) {
  carte.easeTo({ center: [lon, lat], zoom: Math.max(carte.getZoom(), 13.4),
    padding: mobile() ? {} : { top: 80, bottom: 80, left: 0, right: 0 }, duration: mouvementReduit ? 0 : 700 });
}

/* ---------- Paramètres d'analyse ---------- */

function parametresAnalyse() {
  const p = etat.projet;
  // Liste vide = « aucun type » pour l'API : sans filtre, on n'envoie rien.
  return { ...(etat.types.size ? { type: [...etat.types] } : {}), ...(p.cuisine ? { cuisine: [p.cuisine] } : {}),
    rayon: p.rayon, concept: p.concept, reseau: p.reseau.map(({ lat, lon }) => ({ lat, lon })) };
}

/* ---------- Mode projet : le client a décrit son activité ---------- */

// Avec une activité décrite, le moteur d'opportunité (modèle de Huff + critères) remplace les scores propres aux restaurants.
const modeProjet = () => Boolean(etat.projet?.activite);
function parametresProjet() {
  const p = etat.projet;
  return { activite: p.activite, cuisine: (p.cuisine || "").split(",").map((c) => c.trim()).filter(Boolean),
    clientele: p.clientele || [], gamme: p.gamme || "", lieu: p.lieu || "" };
}
function requeteProjet() {
  const p = parametresProjet(), params = new URLSearchParams({ activite: p.activite });
  for (const c of p.cuisine) params.append("cuisine", c);
  for (const c of p.clientele) params.append("clientele", c);
  if (p.gamme) params.set("gamme", p.gamme);
  if (p.lieu) params.set("lieu", p.lieu);
  return params;
}
// Le moteur parle de « note » ; le reste de l'interface lit « percentile » et « rayon_vide ».
const normaliserOpportunite = (p) => ({ ...p, percentile: p.note, rayon_vide: p.plus_proche ?? null });

async function evaluer(points) {
  const ville = etat.projet.ville, projet = modeProjet(), parametres = projet ? parametresProjet() : parametresAnalyse();
  const adresse = projet ? `/api/villes/${ville}/opportunites/evaluer` : `/api/villes/${ville}/evaluer`;
  const resultats = [];
  for (let i = 0; i < points.length; i += 50) {
    const r = await envoyerJson(adresse, "POST",
      { points: points.slice(i, i + 50).map(({ lat, lon }) => ({ lat, lon })), ...parametres });
    resultats.push(...(projet ? r.points.map(normaliserOpportunite) : r.points));
  }
  return resultats;
}

// Un réglage change : tout ce qui dépend de la concurrence est recalculé.
let minuterieAnalyse, minuterieSuggestions;
function reanalyser(immediat = false) {
  clearTimeout(minuterieAnalyse);
  clearTimeout(minuterieSuggestions);
  if (!etat.ville) return;
  etat.version++;
  suggerer.numero = (suggerer.numero || 0) + 1;
  numeroNotes++;
  $("legende-notes").classList.remove("en-cours");
  if (carte.getSource("notes")) source(carte, "notes", vide);
  minuterieAnalyse = setTimeout(() => {
    appliquerFond();
    evaluerAdresses();
    evaluerEssais();
    evaluerLocaux();
    suggerer();
  }, immediat ? 0 : 300);
}

/* ---------- Projet ---------- */

let minuterieSauvegarde, sauvegardeEnCours = Promise.resolve(), nonEnregistre = false, numeroSauvegarde = 0;
// Fermer l'onglet pendant l'enregistrement perdrait la dernière modification : on prévient.
addEventListener("beforeunload", (e) => { if (nonEnregistre) e.preventDefault(); });
function enregistrer() {
  if (!etat.projet) return;
  const numero = ++numeroSauvegarde;
  clearTimeout(minuterieSauvegarde);
  nonEnregistre = true;
  $("sauvegarde").textContent = "Modifications…";
  minuterieSauvegarde = setTimeout(() => {
    sauvegardeEnCours = sauvegardeEnCours.then(async () => {
      $("sauvegarde").textContent = "Enregistrement…";
      const { id, cree, modifie, ...donnees } = etat.projet;
      donnees.types = [...etat.types];
      try {
        const nouveau = await envoyerJson(`/api/projets/${id}`, "PUT", donnees);
        etat.projet.modifie = nouveau.modifie;
        if (numero === numeroSauvegarde) {
          nonEnregistre = false;
          $("sauvegarde").textContent = "Enregistré";
        }
      } catch (erreur) {
        if (numero !== numeroSauvegarde) return;
        $("sauvegarde").textContent = "Non enregistré";
        afficherToast(`Enregistrement impossible : ${erreur.message}`, "Réessayer", enregistrer);
      }
    });
  }, 600);
}

async function ouvrirProjet() {
  const adresse = new URLSearchParams(location.search);
  let id = adresse.get("projet");
  try {
    if (!id) {
      // Ancien lien ?ville=… : on crée un projet pour que le travail soit gardé.
      const ville = adresse.get("ville");
      if (!ville) { location.replace("/"); return; }
      const nouveau = await creerProjet(ville, "Nouvelle recherche");
      id = nouveau.id;
      history.replaceState(null, "", `?projet=${id}`);
    }
    etat.projet = await lireJson(`/api/projets/${encodeURIComponent(id)}`);
  } catch (erreur) {
    if (erreur.statut === 404) retenirProjet(id, false);
    montrerChargement(erreur.statut === 404 ? "Cette recherche n'existe plus" : "La recherche n'a pas pu être ouverte",
      erreur.statut === 404 ? "Le lien est ancien ou la recherche a été supprimée. Vous pouvez en commencer une autre depuis l'accueil." : erreur.message, true);
    document.querySelector(".panneau").innerHTML = `<div class="message erreur" role="alert"><strong>${erreur.statut === 404 ? "Cette recherche n'existe plus." : "La recherche n'a pas pu être ouverte."}</strong>${echapper(erreur.message)}<br><a class="bouton" href="/">Revenir à l'accueil</a></div>`;
    return;
  }
  retenirProjet(etat.projet.id);
  document.querySelectorAll(".panneau input, .panneau select, .panneau textarea, #partager").forEach((el) => { el.disabled = false; });
  afficherProjet();
  // Un projet décrit s'ouvre sur « Où ouvrir », la ville colorée par la note d'opportunité (sauf choix contraire déjà fait).
  if (modeProjet()) { montrerOnglet("suggestions"); if (!fondRetenu) fond = "notes"; }
  etat.types = new Set(etat.projet.types);
  etat.projet.concept ||= "passage";
  document.querySelector(`input[name="concept"][value="${etat.projet.concept}"]`).checked = true;
  $("nom-projet").value = etat.projet.nom;
  document.title = `${etat.projet.nom} · Terroir`;
  for (const [id, cle] of [["rayon", "rayon"], ["ecart", "ecart"]]) {
    $(id).value = etat.projet[cle] ?? $(id).value;
    $(id).dispatchEvent(new Event("input"));
  }
  $("rayon-concurrence").value = zoneConcurrence();
  $("rayon-concurrence-val").textContent = metres(zoneConcurrence());
  $("sauvegarde").textContent = "Enregistré";
  afficherReseau();
  afficherAdresses();
  // Adresse tapée sur l'accueil : la carte s'y place tout de suite, même si la ville met du temps à charger.
  let point = location.hash.match(/^#point=([-\d.]+),([-\d.]+),?(.*)$/);
  if (point && (!Number.isFinite(Number(point[1])) || !Number.isFinite(Number(point[2])) || Math.abs(Number(point[1])) > 90 || Math.abs(Number(point[2])) > 180)) point = null;
  if (point) carte.jumpTo({ center: [Number(point[2]), Number(point[1])], zoom: 14.5 });
  await chargerVille(Boolean(point));
  const cible = location.hash.match(/^#adresse=(.+)$/)?.[1];
  if (cible) {
    history.replaceState(null, "", location.pathname + location.search);
    let cle;
    try { cle = decodeURIComponent(cible); } catch { /* fragment mal encodé : aucune adresse sélectionnée */ }
    if (cle) selectionner("adresse", cle, true);
  }
  // Puis on la teste, comme un clic sur la carte.
  if (point && etat.ville) {
    history.replaceState(null, "", location.pathname + location.search);
    const [lat, lon] = [Number(point[1]), Number(point[2])];
    centrer(lat, lon);
    let libelle = null;
    try { libelle = decodeURIComponent(point[3]) || null; } catch { /* les coordonnées suffisent */ }
    inspecter(lat, lon, libelle);
  }
}

$("nom-projet").addEventListener("input", (e) => {
  etat.projet.nom = e.target.value.trim() || "Projet sans nom";
  document.title = `${etat.projet.nom} · Terroir`;
  enregistrer();
});
$("nom-projet").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });

$("partager").addEventListener("click", async () => {
  const lien = `${location.origin}/app.html?projet=${etat.projet.id}`;
  try { await navigator.clipboard.writeText(lien); afficherToast("Lien copié. Toute personne qui l'a peut voir et modifier cette recherche."); }
  catch { prompt("Copiez ce lien :", lien); }
});

/* ---------- Ville et filtres ---------- */

// Une ville déjà ouverte répond en une seconde ; au-delà, c'est une première ouverture et on prévient.
let minuterieChargement;
function montrerChargement(titre, texte, erreur = false) {
  const zone = $("chargement");
  $("chargement-titre").textContent = titre;
  $("chargement-texte").textContent = texte;
  $("chargement-annonce").textContent = `${titre}. ${texte}`;
  zone.classList.toggle("erreur", erreur);
  $("chargement-retour").hidden = !erreur;
  $("astuce").hidden = true; // rien à cliquer tant que la ville n'est pas là
  if (zone.hidden) { zone.hidden = false; rebondir(zone, { echelle: 0.96, y: 10 }); }
}
function cacherChargement() {
  clearTimeout(minuterieChargement);
  chargementEnCours = false;
  $("chargement").hidden = true;
  $("chargement-etapes").hidden = true;
  $("chargement-duree").textContent = "";
}

// Première ouverture : les vraies étapes du serveur, relues chaque seconde, et le temps écoulé.
let chargementEnCours = false;
const ICONES_ETAPES = { attente: "ph-circle", en_cours: "ph-circle-notch", fait: "ph-check-circle", erreur: "ph-warning-circle" };
const ETATS_ETAPES = { attente: "en attente", en_cours: "en cours", fait: "terminé", erreur: "en erreur" };
const duree = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`; };
async function suivreChargement(code) {
  const debut = performance.now(), liste = $("chargement-etapes");
  let faites = -1;
  while (chargementEnCours) {
    try {
      const r = await lireJson(`/api/villes/${encodeURIComponent(code)}/chargement`);
      if (!chargementEnCours) return;
      if (r?.etapes?.length) {
        liste.hidden = false;
        liste.innerHTML = r.etapes.map((e) => `<li data-etat="${echapper(e.etat)}"><i class="ph ${ICONES_ETAPES[e.etat] || "ph-circle"}" aria-hidden="true"></i>${echapper(e.libelle)}<span class="visuellement-cache"> : ${ETATS_ETAPES[e.etat] || ""}</span></li>`).join("");
        const n = r.etapes.filter((e) => e.etat === "fait").length;
        if (n !== faites) { faites = n; $("chargement-annonce").textContent = `${n} étape${n > 1 ? "s" : ""} terminée${n > 1 ? "s" : ""} sur ${r.etapes.length}.`; }
      }
    } catch { /* serveur sans suivi des étapes : la barre suffit */ }
    if (!chargementEnCours) return;
    $("chargement-duree").textContent = `Depuis ${duree(performance.now() - debut)}`;
    await new Promise((ok) => setTimeout(ok, 1000));
  }
}

async function chargerVille(garderVue = false) {
  $("ville-etat").textContent = "Chargement des données de la ville…";
  afficherSquelettes("suggestions", 5);
  chargementEnCours = true;
  minuterieChargement = setTimeout(() => {
    montrerChargement("Première ouverture de cette ville",
      "Terroir rassemble ses restaurants, commerces, arrêts et habitants. Cela n'arrive qu'une fois : ensuite, la ville s'ouvre en quelques secondes.");
    suivreChargement(etat.projet.ville);
    // Pendant l'attente, la carte se place déjà sur la commune plutôt que sur toute l'Europe.
    if (!garderVue) lireJson(`https://geo.api.gouv.fr/communes/${encodeURIComponent(etat.projet.ville)}?fields=centre`)
      .then((c) => { if (chargementEnCours && !etat.ville && c?.centre?.coordinates) carte.jumpTo({ center: c.centre.coordinates, zoom: 12 }); })
      .catch(() => { /* simple confort : la carte se cadrera à la fin du chargement */ });
  }, 1500);
  try {
    etat.ville = await lireJson(`/api/villes/${encodeURIComponent(etat.projet.ville)}`);
    const attendait = !$("chargement").hidden;
    cacherChargement();
    if (attendait && !essais.length && !etat.focus) $("astuce").hidden = false;
  } catch (erreur) {
    cacherChargement();
    montrerChargement("Cette ville n'a pas pu être chargée", `${erreur.message} Réessayez dans quelques minutes.`, true);
    $("ville-etat").className = "aide erreur";
    $("ville-etat").textContent = `Les données de cette ville n'ont pas pu être chargées : ${erreur.message}`;
    $("suggestions").innerHTML = "";
    return;
  }
  const v = etat.ville;
  champRecherche.disabled = false;
  $("ville-etat").textContent = `${v.nom} · ${nombre.format(v.residents_commune)} habitants · ${nombre.format(v.concurrents.length)} établissements de restauration`;
  construireFiltres(v);
  $("legende-max").textContent = nombre.format(v.carreaux.features.reduce((max, f) => Math.max(max, f.properties.habitants), 0));
  const [s, o, n, e] = v.emprise;
  if (!garderVue) carte.fitBounds([[o, s], [e, n]], { padding: mobile() ? 24 : { top: 90, right: 40, bottom: 40, left: 40 }, duration: 0 });
  carteChargee.then(() => {
    source(carte, "carreaux", v.carreaux);
    source(carte, "commune", { type: "Feature", geometry: v.contour, properties: {} });
    const points = (liste, proprietes) => ({ type: "FeatureCollection", features: (liste || []).map((x, i) => ({
      type: "Feature", geometry: { type: "Point", coordinates: [x.lon, x.lat] }, properties: proprietes(x, i) })) });
    source(carte, "epiceries", points(v.epiceries, (x, i) => ({ nom: x.nom, i })));
    source(carte, "locaux", points(v.locaux, (x, i) => ({ i })));
    appliquerFiltresCarte();
    dessinerConcurrents();
    chargerNotes();
    dessinerReseau();
  });
  reanalyser(true);
}

function construireFiltres(v) {
  const entrees = Object.entries(v.types.amenities);
  const total = entrees.reduce((s, [, n]) => s + n, 0);
  const puces = [["", "Tous", total], ...entrees.map(([valeur, n]) => [valeur, LIBELLES_TYPES[valeur] || valeur, n])];
  $("types").innerHTML = puces.map(([valeur, libelle, compte]) =>
    `<button type="button" class="puce" data-type="${echapper(valeur)}" aria-pressed="${valeur ? etat.types.has(valeur) : etat.types.size === 0}">${echapper(libelle)}<span class="compte">${nombre.format(compte)}</span></button>`).join("");
  $("cuisine").innerHTML = `<option value="">Toutes les cuisines</option>` + Object.entries(v.types.cuisines).map(([valeur, n]) =>
    `<option value="${echapper(valeur)}"${valeur === etat.projet.cuisine ? " selected" : ""}>${echapper(nomCuisine(valeur))} (${nombre.format(n)})</option>`).join("");
  resumerConcurrence();
}

function resumerConcurrence() {
  const quoi = etat.types.size ? [...etat.types].map((t) => LIBELLES_TYPES[t] || t).join(", ") : "Toute la restauration";
  const plat = etat.projet.cuisine ? `, cuisine ${nomCuisine(etat.projet.cuisine)}` : "";
  const nb = etat.ville ? etat.ville.concurrents.filter((c) => correspond(c, etat.types, etat.projet.cuisine)).length : 0;
  $("concurrence-resume").textContent = `${quoi}${plat} · ${nombre.format(nb)} établissements · ${metres(etat.projet.rayon)}`;
}

function dessinerConcurrents() {
  if (!etat.ville || !carte.getSource("concurrents")) return;
  if (modeProjet()) {
    const libelle = etat.opportunites?.profil?.libelle || "Concurrent";
    source(carte, "concurrents", { type: "FeatureCollection", features: (etat.opportunites?.concurrents || []).map((c, i) => ({ type: "Feature",
      geometry: { type: "Point", coordinates: [c.lon, c.lat] }, properties: { i, nom: c.nom || libelle, amenity: libelle, cuisines: "[]", actif: true } })) });
    return;
  }
  source(carte, "concurrents", concurrentsGeojson(etat.ville.concurrents, etat.types, etat.projet.cuisine));
}

$("types").addEventListener("click", (e) => {
  const puce = e.target.closest(".puce");
  if (!puce) return;
  const type = puce.dataset.type;
  if (!type) etat.types.clear();
  else if (etat.types.has(type)) etat.types.delete(type);
  else etat.types.add(type);
  document.querySelectorAll(".puce").forEach((p) =>
    p.setAttribute("aria-pressed", String(p.dataset.type ? etat.types.has(p.dataset.type) : etat.types.size === 0)));
  apresReglage();
});
$("cuisine").addEventListener("change", (e) => { if (etat.projet) { etat.projet.cuisine = e.target.value; apresReglage(); } });
$("concept").addEventListener("change", (e) => { if (etat.projet) { etat.projet.concept = e.target.value; apresReglage(); } });
for (const id of ["rayon", "ecart"]) {
  const curseur = $(id);
  curseur.addEventListener("input", (e) => {
    $(`${id}-val`).textContent = metres(Number(curseur.value));
    if (!etat.projet || !e.isTrusted) return;
    etat.projet[id] = Number(curseur.value);
    apresReglage(id === "ecart");
  });
}
function apresReglage(suggestionsSeules = false) {
  resumerConcurrence();
  dessinerConcurrents();
  rafraichirFocus();
  enregistrer();
  if (suggestionsSeules) {
    suggerer.numero = (suggerer.numero || 0) + 1;
    clearTimeout(minuterieSuggestions);
    minuterieSuggestions = setTimeout(suggerer, 300);
  }
  else reanalyser();
}

/* ---------- Évaluer un point ---------- */

// Sur ordinateur le résultat s'ouvre en bulle sur la carte ; sur téléphone la carte est trop petite,
// il s'affiche en tête du panneau, juste sous la carte.
const zoneResultat = () => $("resultat-mobile");
function montrerResultat(contenu) {
  if (mobile()) {
    bulle.remove();
    zoneResultat().replaceChildren(typeof contenu === "string" ? Object.assign(document.createElement("div"), { innerHTML: contenu }) : contenu);
    zoneResultat().hidden = false;
    zoneResultat().scrollIntoView({ block: "nearest", behavior: mouvementReduit ? "auto" : "smooth" });
  } else if (typeof contenu === "string") bulle.setHTML(contenu);
  else { bulle.setDOMContent(contenu); degagerBulle(); }
  animerResultat(typeof contenu === "string" ? null : contenu);
}
// Le résultat arrive en trois temps : la carte rebondit, l'anneau se remplit, les raisons tombent une à une.
function animerResultat(contenu) {
  if (!contenu) return;
  rebondir(mobile() ? zoneResultat() : bulle.getElement()?.querySelector(".maplibregl-popup-content"), { echelle: 0.94 });
  anneauNote(contenu.querySelector(".note"));
  entrer(contenu.querySelectorAll(".local-info, .critere, .focus-compte, .voisins li, .eval-actions > *"), { delai: 0.2, pas: 0.05, y: 10 });
}
function fermerResultat() { zoneResultat().hidden = true; zoneResultat().replaceChildren(); }

// Histoire d'un local libre en une phrase : d'où vient l'information, et depuis quand.
const moisAnnee = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" });
const ANCIENS = { convenience: "supérette", supermarket: "supermarché", clothes: "boutique de vêtements", bakery: "boulangerie",
  butcher: "boucherie", hairdresser: "salon de coiffure", shoes: "magasin de chaussures", florist: "fleuriste", books: "librairie",
  mobile_phone: "boutique de téléphonie", beauty: "institut de beauté", kiosk: "kiosque", optician: "opticien", pub: "pub", bar: "bar",
  video_games: "jeux vidéo", travel_agency: "agence de voyages", bank: "banque", tobacco: "bureau de tabac", jewelry: "bijouterie", electronics: "électronique", furniture: "magasin de meubles", cafe: "café", fast_food: "restauration rapide", restaurant: "restaurant", yes: "commerce", commerce: "commerce" };
const quand = (d) => (d && Number.isFinite(new Date(d).getTime()) ? ` en ${moisAnnee.format(new Date(d))}` : "");
function histoireLocal(l) {
  const ancien = ANCIENS[l.ancien] || (l.ancien || "commerce").replace(/_/g, " ");
  if (l.source === "sirene") return `${ancien[0].toUpperCase()}${ancien.slice(1)} : fermeture déclarée${quand(l.depuis)}, sans repreneur (registre des entreprises).`;
  return `Signalé vide sur OpenStreetMap. Avant : ${ancien}${l.nom ? ` « ${l.nom} »` : ""}${quand(l.depuis)}.`;
}
const libelleLocal = (l) => l.adresse || (l.nom ? `Ex-${l.nom}` : "Local vide");

function inspecterLocal(l) {
  if (!l) return;
  inspecter(l.lat, l.lon, l.adresse || (l.nom ? `Ex-${l.nom}` : null), histoireLocal(l));
}

// Chaque clic pose un nouveau repère qui reste sur la carte avec sa note : on compare plusieurs endroits d'un coup d'œil.
async function inspecter(lat, lon, libelle, info) {
  if (!etat.ville) return;
  const version = etat.version;
  $("astuce").hidden = true;
  const essai = { lat, lon, libelle: libelle || null, info: info || null, percentile: null };
  const el = pastille("essai", "", "Point testé, calcul en cours");
  el.addEventListener("click", (e) => { e.stopPropagation(); ouvrirEssai(essai); });
  essai.marqueur = reperer(carte, el, [lon, lat]);
  eclore(el);
  essais.push(essai);
  const numero = essai.numero = 1;
  majComparateur();
  ouvrirEssai(essai);
  if (!libelle) adresseProche(lat, lon).then((adresse) => {
    const gardee = etat.projet.adresses.includes(essai.adresse);
    if (!essais.includes(essai) && !gardee) return;
    essai.libelle = adresse;
    if (gardee) {
      essai.adresse.libelle = adresse.slice(0, 200);
      afficherAdresses(); enregistrer();
    }
    if (essais.includes(essai)) noterEssai(essai);
    if (estSelection("point", essai)) document.querySelectorAll(".eval-titre").forEach((t) => { t.textContent = adresse; });
  });
  try {
    const [ev] = await evaluer([{ lat, lon }]);
    if (version !== etat.version || numero !== essai.numero || !essais.includes(essai)) return;
    noterEssai(essai, ev);
    if (estSelection("point", essai)) ouvrirEssai(essai);
  } catch (erreur) {
    if (version !== etat.version || numero !== essai.numero || !essais.includes(essai)) return;
    essai.erreur = erreur.message;
    essai.marqueur.pastille.dataset.niveau = "";
    essai.marqueur.pastille.textContent = "…";
    essai.marqueur.pastille.setAttribute("aria-label", erreur.message);
    if (estSelection("point", essai)) ouvrirEssai(essai);
  }
}

function noterEssai(essai, ev) {
  if (ev) Object.assign(essai, ev, { lat: essai.lat, lon: essai.lon, libelle: essai.libelle, info: essai.info, erreur: null, version: etat.version });
  const el = essai.marqueur.pastille;
  if (essai.percentile == null) return;
  el.textContent = noteSur10(essai.percentile);
  el.dataset.niveau = verdict(essai.percentile).niveau;
  el.setAttribute("aria-label", `Note ${noteSur10(essai.percentile)} sur 10${essai.libelle ? ` : ${essai.libelle}` : ""}`);
  majComparateur();
}

function ouvrirEssai(essai) {
  if (!essais.includes(essai)) return;
  quitterFocus();
  if (etat.selection && etat.selection.genre !== "point") effacerSelection();
  etat.selection = { genre: "point", cle: essai };
  etat.apercu = essai.percentile == null ? null : essai;
  marquerSelection();
  dessinerZone(etat.apercu);
  // Bulle déjà ouverte : on la déplace. La rouvrir déclencherait « close », qui efface la sélection en cours.
  if (!mobile()) { bulle.setLngLat([essai.lon, essai.lat]); if (!bulle.isOpen()) bulle.addTo(carte); }
  montrerResultat(essai.erreur ? `<div class="eval"><p class="eval-erreur">${echapper(essai.erreur)}</p></div>` : etat.apercu ? contenuBulle(essai) : '<div class="eval"><p class="eval-chargement">Calcul en cours…</p></div>');
}

// Un réglage change : les notes des points testés sont recalculées avec les nouveaux réglages.
async function evaluerEssais() {
  const version = etat.version, liste = [...essais];
  if (!liste.length) return;
  const numeros = liste.map((e) => e.numero = (e.numero || 0) + 1);
  try {
    const resultats = await evaluer(liste);
    if (version !== etat.version) return;
    liste.forEach((e, i) => { if (essais.includes(e) && e.numero === numeros[i]) noterEssai(e, resultats[i]); });
    const ouvert = etat.selection?.genre === "point" ? etat.selection.cle : null;
    if (ouvert && liste.includes(ouvert)) ouvrirEssai(ouvert);
  } catch (erreur) {
    if (version !== etat.version) return;
    liste.forEach((e, i) => {
      if (!essais.includes(e) || e.numero !== numeros[i] || e.percentile != null) return;
      e.erreur = erreur.message;
      e.marqueur.pastille.dataset.niveau = "";
      e.marqueur.pastille.textContent = "…";
      e.marqueur.pastille.setAttribute("aria-label", erreur.message);
      if (estSelection("point", e)) ouvrirEssai(e);
    });
  }
}

function retirerEssai(essai) {
  if (estSelection("point", essai)) effacerSelection();
  essai.marqueur.remove();
  essais = essais.filter((e) => e !== essai);
  majComparateur();
}

/* ---------- Comparateur des points testés (d'après « Dynamic Action », 21st.dev) ---------- */

// Fermé : une pilule avec la meilleure note. Ouvert : tous les points classés, survol = repère mis en avant.
function majComparateur() {
  const zone = $("comparateur");
  const boutonActif = document.activeElement?.closest("#comparateur-liste button");
  const essaiActif = boutonActif && essais[Number(boutonActif.closest("li").dataset.i)];
  if (!essais.length) {
    if (zone.contains(document.activeElement)) champRecherche.focus({ preventScroll: true });
    ouvrirComparateur(false, true); zone.hidden = true; return;
  }
  const notes = essais.filter((e) => e.percentile != null).sort((a, b) => b.percentile - a.percentile);
  const meilleur = notes[0];
  zone.hidden = false;
  $("comparateur-note").textContent = meilleur ? noteSur10(meilleur.percentile) : "…";
  $("comparateur-note").dataset.niveau = meilleur ? verdict(meilleur.percentile).niveau : "";
  $("comparateur-texte").textContent = essais.length === 1 ? "1 point testé" : `${essais.length} points testés · meilleure note`;
  $("comparateur-liste").innerHTML = [...notes, ...essais.filter((e) => e.percentile == null)].map((e, rang) => {
    const note = e.percentile != null;
    return `<li data-i="${essais.indexOf(e)}" aria-current="${estSelection("point", e)}">
      <button type="button" class="comparateur-ligne">
        <span class="comparateur-rang">${note ? rang + 1 : ""}</span>
        <span class="comparateur-pastille" data-niveau="${note ? verdict(e.percentile).niveau : ""}">${note ? noteSur10(e.percentile) : "…"}</span>
        <span class="comparateur-lieu">${echapper(e.libelle || "Recherche de l'adresse…")}</span>
      </button>
      <button type="button" class="bouton-icone" data-action="retirer" aria-label="Retirer ${echapper(e.libelle || "ce point")}"><i class="ph ph-x" aria-hidden="true"></i></button>
    </li>`;
  }).join("");
  if (boutonActif) {
    const cible = essaiActif ? $("comparateur-liste").querySelector(`li[data-i="${essais.indexOf(essaiActif)}"] ${boutonActif.dataset.action ? '[data-action="retirer"]' : '.comparateur-ligne'}`)
      : $("comparateur-liste").querySelector("li:last-child .comparateur-ligne");
    cible?.focus({ preventScroll: true });
  }
}

function ouvrirComparateur(ouvrir, instant = false) {
  const zone = $("comparateur"), corps = $("comparateur-corps");
  if (ouvrir === !corps.hidden) return;
  const changer = () => {
    corps.hidden = !ouvrir;
    zone.classList.toggle("ouvert", ouvrir);
    $("comparateur-resume").setAttribute("aria-expanded", String(ouvrir));
  };
  if (calme || instant || zone.hidden) { changer(); return; }
  // La pilule s'étire jusqu'à sa taille ouverte, avec un ressort, au lieu de sauter.
  const avant = zone.getBoundingClientRect();
  changer();
  const apres = zone.getBoundingClientRect();
  M.animate(zone, { width: [`${avant.width}px`, `${apres.width}px`], height: [`${avant.height}px`, `${apres.height}px`] }, RESSORT_VIF)
    .finished.then(() => { zone.style.width = ""; zone.style.height = ""; });
  if (ouvrir) entrer(corps.querySelectorAll(".comparateur-titre, li, #effacer-essais"), { pas: 0.035, y: 8, delai: 0.06 });
}
$("comparateur-resume").addEventListener("click", () => ouvrirComparateur($("comparateur-corps").hidden));
$("comparateur-liste").addEventListener("click", (e) => {
  const essai = essais[Number(e.target.closest("li")?.dataset.i)];
  if (!essai) return;
  if (e.target.closest('[data-action="retirer"]')) {
    if (estSelection("point", essai)) { bulle.remove(); fermerResultat(); effacerSelection(); }
    retirerEssai(essai);
    afficherToast("Point retiré.", "Annuler", () => remettreEssais([essai]));
    return;
  }
  centrer(essai.lat, essai.lon);
  ouvrirEssai(essai);
});
// Survoler une ligne grossit son repère sur la carte : on voit tout de suite où il est.
for (const [evenement, actif] of [["pointerover", true], ["pointerout", false]]) {
  $("comparateur-liste").addEventListener(evenement, (e) => {
    essais[Number(e.target.closest("li")?.dataset.i)]?.marqueur.pastille.classList.toggle("survol", actif);
  });
}
$("effacer-essais").addEventListener("click", () => {
  if (etat.selection?.genre === "point") { bulle.remove(); fermerResultat(); effacerSelection(); }
  const retires = [...essais];
  retires.forEach(retirerEssai);
  afficherToast(`${retires.length} point${retires.length > 1 ? "s" : ""} effacé${retires.length > 1 ? "s" : ""}.`, "Annuler", () => remettreEssais(retires));
});
function remettreEssais(liste) {
  liste.forEach((e) => { e.marqueur.addTo(carte); essais.push(e); });
  majComparateur();
  evaluerEssais(); // les réglages ont pu changer entre-temps
}

// La bulle s'ouvre au-dessus du point : si elle passe sous la barre de recherche, on descend la carte.
function degagerBulle() {
  // Un déplacement en cours serait interrompu : on attend que la carte s'arrête.
  if (carte.isMoving()) { carte.once("moveend", degagerBulle); return; }
  requestAnimationFrame(() => {
    const el = bulle.getElement();
    if (!el) return;
    const b = el.getBoundingClientRect(), c = carte.getContainer().getBoundingClientRect();
    const marge = mobile() ? 64 : 84;
    // La légende occupe le bas gauche : si la bulle descend jusque-là, elle doit passer à sa droite.
    const dy = b.top - c.top < marge ? b.top - c.top - marge : 0;
    const legende = document.querySelector(".legende")?.getBoundingClientRect();
    const gauche = legende?.width && b.bottom - dy > legende.top ? legende.right + 12 : c.left + 16; // bas de la bulle après le déplacement vertical
    const droite = c.right - 16;
    const dx = b.left < gauche ? b.left - gauche : b.right > droite ? b.right - droite : 0;
    if (dx || dy) carte.panBy([dx, dy], { duration: mouvementReduit ? 0 : 400 });
  });
}

// « Mieux que 100 % » serait faux : le point lui-même fait partie de la ville.
const pourcent = (p) => `${nombre.format(Math.min(99, Math.round(p)))} %`;
// Une note sur 10 se lit d'un coup d'œil ; elle reste le rang de l'emplacement dans la ville.
const noteSur10 = (p) => Math.min(9.9, p / 10).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const MOTS = { 4: "Très bon emplacement", 3: "Bon emplacement", 2: "Emplacement moyen", 1: "Emplacement faible" };

/* ---------- Concurrence : tous les restaurants comparables dans une zone réglable ---------- */

const ZONE_DEFAUT = 500;
// En mode projet, la zone et les concurrents sont ceux de l'activité décrite (profil du moteur d'opportunité).
const zoneConcurrence = () => (modeProjet() && etat.opportunites?.profil?.rayon) || (etat.projet?.rayon_concurrence ?? ZONE_DEFAUT);
// Distance en mètres : à l'échelle d'une ville, la projection équirectangulaire suffit largement.
function distanceM(lat1, lon1, lat2, lon2) {
  const x = (lon2 - lon1) * 111320 * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  return Math.hypot(x, (lat2 - lat1) * 110574);
}
const comparables = () => (modeProjet() ? etat.opportunites?.concurrents || []
  : (etat.ville?.concurrents || []).filter((c) => correspond(c, etat.types, etat.projet.cuisine)));
function concurrentsAutour(lat, lon, rayon = zoneConcurrence()) {
  return comparables().filter((c) => distanceM(lat, lon, c.lat, c.lon) <= rayon);
}
// Repère : le nombre de concurrents autour de chaque carreau habité de la ville, recalculé seulement si un réglage change.
let reference = { cle: "", comptes: [] };
function comptesReference() {
  const rayon = zoneConcurrence(), cle = `${etat.projet.ville}|${[...etat.types].sort()}|${etat.projet.cuisine}|${rayon}`;
  if (reference.cle !== cle && etat.ville) {
    const liste = comparables();
    const comptes = etat.ville.carreaux.features.filter((f) => f.properties.habitants > 0).map((f) => {
      const coins = f.geometry.coordinates[0].slice(0, 4);
      const lat = coins.reduce((s, c) => s + c[1], 0) / 4, lon = coins.reduce((s, c) => s + c[0], 0) / 4;
      return liste.reduce((n, c) => n + (distanceM(lat, lon, c.lat, c.lon) <= rayon ? 1 : 0), 0);
    });
    reference = { cle, comptes };
  }
  return reference.comptes;
}
// Part des lieux habités de la ville qui ont plus de concurrents que ce point : 100 = le plus tranquille.
function tranquillite(nombre) {
  const comptes = comptesReference();
  if (!comptes.length) return 50;
  let plus = 0, autant = 0;
  for (const c of comptes) { if (c > nombre) plus++; else if (c === nombre) autant++; }
  return (100 * (plus + autant / 2)) / comptes.length;
}
function critereConcurrence(ev) {
  const k = concurrentsAutour(ev.lat, ev.lon).length, zone = zoneConcurrence(), t = tranquillite(k), d = ev.rayon_vide;
  return { cle: "concurrence", icone: "ph-storefront", genre: ton(t), barre: t,
    titre: { plus: "Peu de concurrence", neutre: "Concurrence normale", moins: "Forte concurrence" }[ton(t)],
    valeur: k ? accord(k, "concurrent") : "aucun",
    texte: `${k ? accord(k, "restaurant comparable", "restaurants comparables") : "Aucun restaurant comparable"} à moins de ${metres(zone)}`
      + (d != null ? `, le plus proche à ${metres(d)}.` : ".") };
}

// Ce qui joue pour ou contre, critère par critère : un titre en mots simples, une valeur, une barre, une phrase.
// La barre se lit « plus c'est long, mieux c'est » ; pour la concurrence elle mesure la place libre autour.
const ton = (p) => (p >= 70 ? "plus" : p >= 40 ? "neutre" : "moins");
function criteres(ev) {
  const a = ev.activite || {}, d = ev.rayon_vide;
  const passage = { cle: "passage", icone: "ph-person-simple-walk", genre: ton(ev.percentile_passage), barre: ev.percentile_passage,
    titre: { plus: "Rue animée", neutre: "Passage moyen", moins: "Peu de passage" }[ton(ev.percentile_passage)],
    valeur: `${noteSur10(ev.percentile_passage)}/10`,
    texte: `${accord(a.commerce ?? 0, "commerce")} et ${accord(a.transport ?? 0, "arrêt")} de bus ou de tram à moins de 300 m` };
  const concurrence = critereConcurrence(ev);
  const quartier = { cle: "quartier", icone: "ph-house-line", genre: ton(ev.percentile_quartier), barre: ev.percentile_quartier,
    titre: { plus: "Habitants mal servis", neutre: "Habitants du quartier", moins: "Quartier déjà servi" }[ton(ev.percentile_quartier)],
    valeur: `${noteSur10(ev.percentile_quartier)}/10`,
    texte: ev.percentile_quartier < 40 && !ev.population_nette ? "Les habitants autour ont déjà un restaurant plus près"
      : `${nombre.format(ev.population_nette)} habitants auraient ici leur restaurant le plus proche` };
  // Le critère qui fait la note vient en premier.
  const lignes = etat.projet.concept === "quartier" ? [quartier, concurrence, passage] : [passage, concurrence, quartier];
  if (ev.cannibalisation > 0) lignes.push({ icone: "ph-warning", genre: "moins", titre: "Concurrence avec vous-même",
    valeur: `−${nombre.format(ev.cannibalisation)} hab.`, texte: `Prendrait ${nombre.format(ev.cannibalisation)} habitants à vos propres restaurants` });
  return lignes;
}
// Dans la fiche ouverte, la ligne « concurrence » porte son propre curseur : la zone se règle sans quitter la carte.
const ICONES_RAISONS = { plus: "ph-check-circle", moins: "ph-warning-circle", neutre: "ph-minus-circle" };
const GENRES_LUS = { plus: "Atout : ", moins: "Point faible : " }; // l'icône seule ne dit rien aux lecteurs d'écran
const listeRaisons = (ev) => `<ul class="criteres">${(ev.raisons || []).map((r, i) =>
  `<li class="critere critere-raison" data-genre="${echapper(r.genre)}" style="--i:${i}">
    <i class="ph ${ICONES_RAISONS[r.genre] || "ph-minus-circle"}" aria-hidden="true"></i>
    <span class="critere-titre"><span class="visuellement-cache">${GENRES_LUS[r.genre] || ""}</span>${echapper(r.titre)}</span><span class="critere-valeur"></span>
    <span class="critere-texte">${echapper(r.texte)}</span>
  </li>`).join("")}</ul>`;
const listePoints = (ev, avecZone = false) => ev.raisons ? listeRaisons(ev) : `<ul class="criteres">${criteres(ev).map((c, i) =>
  `<li class="critere" data-cle="${c.cle || ""}" data-genre="${c.genre}" style="--i:${i}${c.barre == null ? "" : `;--n:${Math.max(3, Math.min(100, c.barre))}%`}"${
    c.cle === "concurrence" ? ` data-lat="${ev.lat}" data-lon="${ev.lon}" data-vide="${ev.rayon_vide ?? ""}"` : ""}>
    <i class="ph ${c.icone}" aria-hidden="true"></i>
    <span class="critere-titre">${c.titre}</span>
    <span class="critere-valeur">${echapper(c.valeur)}</span>
    ${c.barre == null ? "" : `<span class="critere-barre" aria-hidden="true"><span></span></span>`}
    <span class="critere-texte">${echapper(c.texte)}</span>
    ${c.cle === "concurrence" && avecZone ? `<label class="critere-zone"><span>Zone des concurrents</span><input type="range" min="200" max="2000" step="100" value="${zoneConcurrence()}" aria-valuetext="${metres(zoneConcurrence())}" data-zone><output>${metres(zoneConcurrence())}</output></label>` : ""}
  </li>`).join("")}</ul>`;

// Le rayon change : chaque ligne « concurrence » visible est recalculée sur place (le curseur garde la main).
function majLigneConcurrence(li) {
  const c = critereConcurrence({ lat: Number(li.dataset.lat), lon: Number(li.dataset.lon), rayon_vide: li.dataset.vide === "" ? null : Number(li.dataset.vide) });
  li.dataset.genre = c.genre;
  li.style.setProperty("--n", `${Math.max(3, Math.min(100, c.barre))}%`);
  li.querySelector(".critere-titre").textContent = c.titre;
  li.querySelector(".critere-valeur").textContent = c.valeur;
  li.querySelector(".critere-texte").textContent = c.texte;
}
function changerZone(valeur, origine) {
  etat.projet.rayon_concurrence = valeur;
  document.querySelectorAll("[data-zone]").forEach((curseur) => {
    if (curseur !== origine) curseur.value = valeur;
    curseur.nextElementSibling.textContent = metres(valeur);
    curseur.setAttribute("aria-valuetext", metres(valeur)); // lu « 1,5 km » plutôt que « 1500 »
  });
  if (origine !== $("rayon-concurrence")) $("rayon-concurrence").value = valeur;
  $("rayon-concurrence-val").textContent = metres(valeur);
  document.querySelectorAll('.critere[data-cle="concurrence"]').forEach(majLigneConcurrence);
  dessinerZoneConcurrence();
  enregistrer();
}
document.addEventListener("input", (e) => { if (e.target.matches?.("[data-zone]") && etat.projet) changerZone(Number(e.target.value), e.target); });
$("rayon-concurrence").addEventListener("input", (e) => {
  $("rayon-concurrence-val").textContent = metres(Number(e.target.value));
  if (etat.projet && e.isTrusted) changerZone(Number(e.target.value), e.target);
});

function blocVerdict(ev) {
  const v = verdict(ev.percentile);
  // Anneau : l'arc rempli dit la note d'un coup d'œil, le chiffre la précise.
  return `<div class="note" data-niveau="${v.niveau}" data-pourcent="${Math.min(99, ev.percentile)}">
    <span class="anneau" aria-label="Note : ${noteSur10(ev.percentile)} sur 10">
      <svg viewBox="0 0 60 60" aria-hidden="true"><circle class="anneau-fond" cx="30" cy="30" r="26"/><circle class="anneau-valeur" cx="30" cy="30" r="26"
        stroke-dasharray="${CIRCONFERENCE}" stroke-dashoffset="${CIRCONFERENCE * (1 - Math.min(99, ev.percentile) / 100)}"/></svg>
      <span class="anneau-chiffre" aria-hidden="true">${noteSur10(ev.percentile)}</span><small aria-hidden="true">/10</small>
    </span>
    <span class="note-texte"><strong>${MOTS[v.niveau]}</strong>meilleur que ${pourcent(ev.percentile)} des emplacements de ${echapper(etat.ville.nom)}</span>
  </div>
  <p class="note-base">${modeProjet() ? baseProjet() : etat.projet.concept === "quartier"
    ? "Pour un restaurant de quartier, la note compte surtout les habitants qui vous auraient comme restaurant le plus proche."
    : "Pour un lieu de passage, la note compte surtout l'animation de la rue. Les restaurants voisins en font souvent partie."}</p>`;
}

// Ce que la note regarde le plus, d'après les poids du profil de l'activité.
const LIBELLES_POIDS = { demande: "les clients à portée (modèle de Huff)", passage: "l'animation de la rue", actifs: "les salariés des bureaux voisins",
  etudiants: "les étudiants", complements: "les commerces qui amènent des clients", pole: "les commerces du même type qui forment un pôle" };
function baseProjet() {
  const profil = etat.opportunites?.profil;
  if (!profil) return "La note compare cet endroit à tous les emplacements de la ville pour votre projet.";
  const principaux = Object.entries(profil.poids || {}).filter(([cle, poids]) => poids > 0 && LIBELLES_POIDS[cle])
    .sort((a, b) => b[1] - a[1]).slice(0, 2).map(([cle]) => LIBELLES_POIDS[cle]);
  return `Pour ce projet (${profil.libelle.toLowerCase()}), la note compte surtout ${principaux.join(" et ")}.`;
}
const nomProche = (c) => (Array.isArray(c) ? c[0] : c.nom) || "Sans nom";
const distanceProche = (c) => (Array.isArray(c) ? c[1] : c.distance ?? c.d);
function detailsOpportunite(ev) {
  const rayon = etat.opportunites?.profil?.rayon ?? 500;
  const entier = (x) => (x == null || !Number.isFinite(x) ? "–" : nombre.format(Math.round(x)));
  const lignes = [
    ["Clients potentiels (modèle de Huff)", ev.demande == null ? "–" : `≈ ${entier(ev.demande)}`],
    ["Habitants pour qui vous seriez le plus proche (Voronoï)", entier(ev.voronoi)],
    [`Habitants à moins de ${metres(rayon)}`, entier(ev.habitants_zone)],
    [`Concurrents directs à moins de ${metres(rayon)}`, entier(ev.concurrents_zone ?? 0)],
  ];
  const proches = (ev.noms_proches || []).slice(0, 3);
  return `<details class="details-eval"><summary>Voir le détail</summary>
    <dl class="eval-chiffres">${lignes.map(([l, v]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join("")}</dl>
    ${proches.length ? `<h3>Concurrents les plus proches</h3><ul class="touches">${proches.map((c) => `<li><span translate="no">${echapper(nomProche(c))}</span><span>${distanceProche(c) == null ? "" : metres(distanceProche(c))}</span></li>`).join("")}</ul>` : ""}
  </details>`;
}

function detailsEvaluation(ev) {
  if (ev.raisons) return detailsOpportunite(ev);
  const lignes = [
    ["Note « restaurant de passage »", `${noteSur10(ev.percentile_passage)}/10`],
    ["Note « restaurant de quartier »", `${noteSur10(ev.percentile_quartier)}/10`],
    ["Écoles à moins de 300 m", nombre.format(ev.activite?.etude ?? 0)],
    ["Bureaux à moins de 300 m", nombre.format(ev.activite?.bureau ?? 0)],
  ];
  const touches = ev.concurrents_touches.slice(0, 3);
  return `<details class="details-eval"><summary>Voir le détail</summary>
    <dl class="eval-chiffres">${lignes.map(([l, v]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join("")}</dl>
    ${touches.length ? `<h3>Restaurants qui perdraient des clients</h3><ul class="touches">${touches.map((c) => `<li><span translate="no">${echapper(c.nom)}</span><span>${nombre.format(c.population_perdue)} hab.</span></li>`).join("")}</ul>` : ""}
  </details>`;
}

// Aucune base ouverte ne liste les locaux à louer : on renvoie vers une recherche d'annonces autour du lieu.
function lienAnnonces(ev) {
  const lieu = ev.libelle && !ev.libelle.startsWith("Point ") ? ev.libelle.replace(/^\d+\s*[a-zA-Z]?\s+/, "") : etat.ville.nom;
  return `https://www.google.com/search?q=${encodeURIComponent(`local commercial à louer ${lieu}`)}`;
}

function contenuBulle(ev) {
  const div = document.createElement("div");
  div.className = "eval";
  div.innerHTML = `<p class="eval-titre">${echapper(ev.libelle || "Recherche de l'adresse…")}</p>
    ${ev.info ? `<p class="local-info"><i class="ph ph-storefront" aria-hidden="true"></i><span><strong>Local probablement libre</strong>${echapper(ev.info)} À vérifier sur place.</span></p>` : ""}
    ${blocVerdict(ev)}
    ${listePoints(ev, true)}
    ${ev.dans_commune ? "" : `<p class="aide">En dehors de la commune : comparé quand même à ${echapper(etat.ville.nom)}.</p>`}
    <div class="eval-actions">
      <button type="button" class="bouton" data-action="garder"><i class="ph ph-bookmark-simple" aria-hidden="true"></i>Garder cette adresse</button>
      <a class="bouton-discret" data-action="annonces" target="_blank" rel="noopener" href="${lienAnnonces(ev)}"><i class="ph ph-magnifying-glass" aria-hidden="true"></i>Chercher des locaux à louer ici</a>
      ${modeProjet() ? "" : `<button type="button" class="bouton-lien" data-action="reseau">C'est déjà un de mes restaurants</button>`}
    </div>`;
  // L'adresse arrive parfois après coup : le lien d'annonces suit.
  div.querySelector('[data-action="annonces"]').addEventListener("click", (e) => { e.currentTarget.href = lienAnnonces(etat.apercu ?? ev); });
  div.querySelector('[data-action="garder"]').addEventListener("click", () => garderApercu());
  div.querySelector('[data-action="reseau"]')?.addEventListener("click", () => ajouterAuReseau(ev));
  return div;
}

// Seules les fiches nouvelles entrent en cascade : changer un statut ne refait pas toute la liste.
function animerNouveaux(listeEl) {
  const vus = (listeEl._vus ??= new Set());
  listeEl._vus = new Set();
  const nouveaux = [...listeEl.children].filter((li) => {
    const cle = (li.dataset.id ?? li.dataset.i ?? li.dataset.local ?? "") + "|" + li.textContent.trim().slice(0, 40);
    const neuf = !vus.has(cle); listeEl._vus.add(cle); return neuf && !li.classList.contains("squelette");
  });
  entrer(nouveaux, { pas: 0.05, y: 12 });
}

/* ---------- Mes adresses ---------- */

function garderApercu() {
  const ev = etat.apercu;
  if (!ev) return;
  const adresse = garder({ lat: ev.lat, lon: ev.lon, libelle: ev.libelle }, ev);
  if (adresse) { ev.adresse = adresse; retirerEssai(ev); }
}

function garder(point, ev) {
  if (etat.projet.adresses.length >= 200) { afficherToast("Une recherche garde au plus 200 adresses."); return; }
  const adresse = { id: identifiant(), lat: point.lat, lon: point.lon, libelle: (point.libelle || "Adresse sans nom").slice(0, 200), note: "", statut: "a_etudier" };
  etat.projet.adresses.push(adresse);
  const actuel = ev && ev.version === etat.version;
  if (actuel) etat.evaluations.set(adresse.id, ev);
  enregistrer();
  afficherAdresses();
  montrerOnglet("adresses");
  selectionner("adresse", adresse.id, false);
  if (!actuel) evaluerAdresses();
  afficherToast("Adresse ajoutée à vos adresses.");
  return adresse;
}

async function evaluerAdresses() {
  const version = etat.version;
  const numero = evaluerAdresses.numero = (evaluerAdresses.numero || 0) + 1;
  const adresses = [...etat.projet.adresses];
  if (!etat.ville || !adresses.length) { afficherAdresses(); return; }
  try {
    const resultats = await evaluer(adresses);
    if (version !== etat.version || numero !== evaluerAdresses.numero) return;
    adresses.forEach((a, i) => { if (etat.projet.adresses.includes(a)) etat.evaluations.set(a.id, resultats[i]); });
    $("adresses-etat").innerHTML = "";
    afficherAdresses();
    if (etat.selection?.genre === "adresse") selectionner("adresse", etat.selection.cle, false);
    return;
  } catch (erreur) {
    if (version !== etat.version || numero !== evaluerAdresses.numero) return;
    $("adresses-etat").innerHTML = `<div class="message erreur" role="alert"><strong>Le calcul n'a pas abouti.</strong>${echapper(erreur.message)}</div>`;
  }
  afficherAdresses();
}

const STATUTS = { a_etudier: "À étudier", visite: "Visité", retenu: "Retenu", ecarte: "Écarté" };

function afficherAdresses() {
  const adresses = etat.projet.adresses;
  const actif = document.activeElement, ficheActive = actif?.closest("#adresses .fiche");
  const debut = actif?.selectionStart, fin = actif?.selectionEnd;
  $("compte-adresses").textContent = adresses.length;
  $("outils-adresses").hidden = !adresses.length;
  if (!adresses.length) {
    $("adresses").innerHTML = "";
    $("adresses-etat").innerHTML = `<div class="vide">
      <i class="ph ph-map-pin-plus" aria-hidden="true"></i>
      <strong>Testez votre première adresse</strong>
      <p>Tapez l'adresse d'un local dans la barre de recherche, ou cliquez n'importe où sur la carte. Vous obtenez une note sur 10 qui compare cet endroit à tout le reste de la ville.</p>
      <button type="button" class="bouton-discret" data-vers="suggestions">Voir les meilleurs coins de la ville</button>
    </div>`;
    dessinerMarqueursAdresses();
    return;
  }
  if ($("adresses-etat").querySelector(".vide")) $("adresses-etat").innerHTML = "";
  const score = (a) => etat.evaluations.get(a.id)?.percentile ?? -1;
  const tries = [...adresses].sort((a, b) => (a.statut === "ecarte") - (b.statut === "ecarte") || score(b) - score(a));
  $("adresses").innerHTML = tries.map((a) => {
    const ev = etat.evaluations.get(a.id);
    const v = ev ? verdict(ev.percentile) : null;
    return `<li class="fiche" data-id="${echapper(a.id)}" data-statut="${echapper(a.statut)}" aria-current="${estSelection("adresse", a.id)}">
      <button type="button" class="fiche-tete" aria-expanded="${estSelection("adresse", a.id)}" aria-controls="detail-${echapper(a.id)}">
        <span class="fiche-libelle">${echapper(a.libelle)}</span>
        ${ev ? `<span class="fiche-score">${noteSur10(ev.percentile)}<small>/10 · ${MOTS[v.niveau].toLowerCase()}</small></span>
          <span class="fiche-barre" style="width:${Math.max(3, ev.percentile)}%"></span>
          ${a.statut !== "a_etudier" ? `<span class="fiche-meta">${STATUTS[a.statut]}</span>` : ""}`
        : `<span class="fiche-meta">Calcul en cours…</span>`}
      </button>
      <div class="fiche-detail" id="detail-${echapper(a.id)}">
        ${ev ? `${listePoints({ ...ev, lat: a.lat, lon: a.lon })}${detailsEvaluation(ev)}` : ""}
        <div class="fiche-champs">
          <label>Statut
            <select data-champ="statut">${Object.entries(STATUTS).map(([k, l]) => `<option value="${k}"${k === a.statut ? " selected" : ""}>${l}</option>`).join("")}</select>
          </label>
          <label>Note
            <textarea data-champ="note" rows="3" maxlength="2000" placeholder="Loyer, surface, visite du 12…">${echapper(a.note)}</textarea>
          </label>
        </div>
        <button type="button" class="bouton-lien" data-action="supprimer"><i class="ph ph-trash" aria-hidden="true"></i>Retirer cette adresse</button>
      </div>
    </li>`;
  }).join("");
  if (ficheActive) {
    const fiche = $("adresses").querySelector(`[data-id="${CSS.escape(ficheActive.dataset.id)}"]`);
    const cible = fiche?.querySelector(actif.dataset.champ ? `[data-champ="${actif.dataset.champ}"]` : actif.dataset.action ? '[data-action="supprimer"]' : actif.matches("summary") ? "summary" : ".fiche-tete");
    if (actif.matches("summary")) cible?.closest("details").setAttribute("open", "");
    cible?.focus({ preventScroll: true });
    if (debut != null) cible?.setSelectionRange(debut, fin);
  }
  animerNouveaux($("adresses"));
  dessinerMarqueursAdresses();
}

$("adresses").addEventListener("click", (e) => {
  const fiche = e.target.closest(".fiche");
  if (!fiche) return;
  if (e.target.closest(".fiche-tete")) selectionner("adresse", fiche.dataset.id, true);
  if (e.target.closest('[data-action="supprimer"]')) supprimerAdresse(fiche.dataset.id);
});
$("adresses").addEventListener("input", (e) => {
  const champ = e.target.dataset.champ;
  const fiche = e.target.closest(".fiche");
  if (!champ || !fiche) return;
  const a = etat.projet.adresses.find((x) => x.id === fiche.dataset.id);
  a[champ] = e.target.value;
  enregistrer();
  if (champ === "statut") { fiche.dataset.statut = a.statut; afficherAdresses(); }
});
document.addEventListener("click", (e) => { const vers = e.target.closest("[data-vers]"); if (vers) montrerOnglet(vers.dataset.vers); });

function supprimerAdresse(id) {
  const i = etat.projet.adresses.findIndex((a) => a.id === id);
  if (i < 0) return;
  const [retiree] = etat.projet.adresses.splice(i, 1);
  etat.evaluations.delete(id);
  if (estSelection("adresse", id)) effacerSelection();
  enregistrer();
  afficherAdresses();
  ($("adresses").querySelectorAll(".fiche-tete")[Math.min(i, etat.projet.adresses.length - 1)] || $("onglet-adresses")).focus({ preventScroll: true });
  afficherToast("Adresse retirée.", "Annuler", () => {
    if (etat.projet.adresses.length >= 200) { afficherToast("Une recherche garde au plus 200 adresses."); return; }
    etat.projet.adresses.splice(i, 0, retiree);
    enregistrer();
    afficherAdresses();
    evaluerAdresses(); // L'adresse a pu être retirée pendant son calcul.
  });
}

function dessinerMarqueursAdresses() {
  const idActif = document.activeElement?.matches(".pastille-adresse") ? document.activeElement.dataset.id : null;
  marqueursAdresses.forEach((m) => m.remove());
  marqueursAdresses = etat.projet.adresses.map((a) => {
    const el = pastille("adresse", "", `Mon adresse : ${a.libelle}`);
    const ev = etat.evaluations.get(a.id);
    if (ev) { el.insertAdjacentText("beforeend", noteSur10(ev.percentile)); el.classList.add("avec-note"); }
    el.dataset.statut = a.statut;
    el.dataset.id = a.id;
    el.setAttribute("aria-current", String(estSelection("adresse", a.id)));
    el.addEventListener("click", (e) => { e.stopPropagation(); basculerPanneau(true); montrerOnglet("adresses"); selectionner("adresse", a.id, true); });
    eclore(el);
    return reperer(carte, el, [a.lon, a.lat]);
  });
  if (idActif) marqueursAdresses[etat.projet.adresses.findIndex((a) => a.id === idActif)]?.pastille.focus({ preventScroll: true });
}

/* ---------- Suggestions ---------- */

async function suggerer() {
  if (!etat.ville) return;
  if (modeProjet()) return suggererProjet();
  const version = etat.version;
  const p = etat.projet;
  const params = new URLSearchParams();
  for (const t of etat.types) params.append("type", t);
  if (p.cuisine) params.append("cuisine", p.cuisine);
  params.set("n", p.n);
  params.set("rayon", p.rayon ?? "aucun");
  params.set("ecart", p.ecart);
  params.set("concept", p.concept);
  for (const r of p.reseau) params.append("reseau", `${r.lat},${r.lon}`);
  const numero = (suggerer.numero = (suggerer.numero || 0) + 1);
  if ($("suggestions").contains(document.activeElement) || marqueursSuggestions.some((m) => m.pastille === document.activeElement)) $("onglet-suggestions").focus({ preventScroll: true });
  if (etat.selection?.genre === "suggestion") effacerSelection();
  etat.suggestions = null;
  dessinerMarqueursSuggestions();
  afficherSquelettes("suggestions", p.n);
  try {
    const resultat = await lireJson(`/api/villes/${p.ville}/recommandations?${params}`);
    if (numero !== suggerer.numero || version !== etat.version) return;
    etat.suggestions = resultat;
    afficherSuggestions();
  } catch (erreur) {
    if (numero !== suggerer.numero || version !== etat.version) return;
    $("suggestions").innerHTML = "";
    $("suggestions-etat").innerHTML = `<div class="message erreur" role="alert"><strong>Les suggestions n'ont pas pu être calculées.</strong>${echapper(erreur.message)}<br><button type="button" class="bouton">Réessayer</button></div>`;
    $("suggestions-etat").querySelector("button").addEventListener("click", suggerer);
  }
}

async function suggererProjet() {
  const version = etat.version;
  const numero = (suggerer.numero = (suggerer.numero || 0) + 1);
  if ($("suggestions").contains(document.activeElement)) $("onglet-suggestions").focus({ preventScroll: true });
  if (etat.selection?.genre === "suggestion") effacerSelection();
  etat.suggestions = null;
  dessinerMarqueursSuggestions();
  afficherSquelettes("suggestions", etat.projet.n || 5);
  try {
    const r = await lireJson(`/api/villes/${etat.projet.ville}/opportunites?${requeteProjet()}&n=${etat.projet.n || 5}`);
    if (numero !== suggerer.numero || version !== etat.version) return;
    etat.opportunites = r;
    etat.suggestions = { sites: r.sites.map(normaliserOpportunite) };
    const n = r.concurrents.length;
    $("ville-etat").textContent = `${etat.ville.nom} · ${nombre.format(etat.ville.residents_commune)} habitants · ${nombre.format(n)} ${n > 1 ? "concurrents directs" : "concurrent direct"} (${r.profil.libelle.toLowerCase()})`;
    afficherProjet();
    dessinerConcurrents();
    afficherSuggestions();
  } catch (erreur) {
    if (numero !== suggerer.numero || version !== etat.version) return;
    $("suggestions").innerHTML = "";
    $("suggestions-etat").innerHTML = `<div class="message erreur" role="alert"><strong>Les emplacements n'ont pas pu être calculés.</strong>${echapper(erreur.message)}<br><button type="button" class="bouton">Réessayer</button></div>`;
    $("suggestions-etat").querySelector("button").addEventListener("click", suggerer);
  }
}

function afficherSquelettes(liste, n) {
  $(`${liste}-etat`).innerHTML = "";
  $(liste).innerHTML = Array.from({ length: n }, () => `<li class="squelette" aria-hidden="true"></li>`).join("");
}

function afficherSuggestions() {
  const { sites } = etat.suggestions;
  if (modeProjet()) { afficherSuggestionsProjet(sites); return; }
  const quartier = etat.projet.concept === "quartier";
  $("suggestions-aide").textContent = quartier
    ? `Les ${sites.length} coins de ${etat.ville.nom} où beaucoup d'habitants n'ont pas de restaurant près de chez eux.`
    : `Les ${sites.length} coins de ${etat.ville.nom} où il y a le plus de passage. C'est là que les restaurants ouverts depuis 2022 se sont le plus installés.`;
  $("suggestions-etat").innerHTML = sites.length ? "" : `<div class="message"><strong>Aucune zone à proposer.</strong>Augmentez la distance que vos clients acceptent de parcourir, ou retirez le filtre de cuisine.</div>`;
  $("suggestions").innerHTML = sites.map((s, i) => {
    const a = s.activite || {};
    return `<li class="fiche" style="--i:${i}" data-i="${i}" aria-current="${estSelection("suggestion", i)}">
    <button type="button" class="fiche-tete fiche-tete-rang" aria-expanded="${estSelection("suggestion", i)}" aria-controls="sugg-${i}">
      <span class="fiche-rang">${i + 1}</span>
      <span class="fiche-score">${noteSur10(s.percentile ?? 0)}<small>/10</small></span>
      <span class="fiche-barre" style="width:${Math.max(3, s.percentile ?? 0)}%"></span>
      <span class="fiche-meta">${quartier
        ? `${nombre.format(s.population_nette)} habitants sans restaurant plus proche`
        : `${accord(a.commerce ?? 0, "commerce")} et ${accord(a.transport ?? 0, "arrêt")} autour`}</span>
    </button>
    <div class="fiche-detail" id="sugg-${i}">
      ${listePoints(s)}
      ${detailsEvaluation(s)}
      <button type="button" class="bouton" data-action="garder"><i class="ph ph-bookmark-simple" aria-hidden="true"></i>Garder cette zone</button>
    </div>
  </li>`;
  }).join("");
  animerNouveaux($("suggestions"));
  dessinerMarqueursSuggestions();
  if (etat.selection?.genre === "suggestion") selectionner("suggestion", etat.selection.cle, false);
}

// Mode projet : chaque coin proposé dit pourquoi, et signale un local probablement libre tout près.
function afficherSuggestionsProjet(sites) {
  const profil = etat.opportunites?.profil || {}, rayon = profil.rayon ?? 500;
  $("suggestions-aide").textContent = `Les ${sites.length} meilleurs emplacements de ${etat.ville.nom} pour votre projet (${(profil.libelle || "").toLowerCase()}). `
    + "Chaque note combine les clients à portée (modèle de Huff), la concurrence directe, le passage et les commerces voisins.";
  $("suggestions-etat").innerHTML = sites.length ? "" : `<div class="message"><strong>Aucun emplacement à proposer.</strong>Essayez une description plus générale, par exemple sans type de cuisine.</div>`;
  $("suggestions").innerHTML = sites.map((s, i) => `<li class="fiche" style="--i:${i}" data-i="${i}" aria-current="${estSelection("suggestion", i)}">
    <button type="button" class="fiche-tete fiche-tete-rang" aria-expanded="${estSelection("suggestion", i)}" aria-controls="sugg-${i}">
      <span class="fiche-rang">${i + 1}</span>
      <span class="fiche-score">${noteSur10(s.percentile ?? 0)}<small>/10</small></span>
      <span class="fiche-barre" style="width:${Math.max(3, s.percentile ?? 0)}%"></span>
      <span class="fiche-meta">${s.demande == null ? "" : `≈ ${nombre.format(Math.round(s.demande))} clients potentiels · `}${s.concurrents_zone ? accord(s.concurrents_zone, "concurrent") : "aucun concurrent"} à moins de ${metres(rayon)}${s.local ? " · local libre" : ""}</span>
    </button>
    <div class="fiche-detail" id="sugg-${i}">
      ${s.local ? `<p class="local-info"><i class="ph ph-storefront" aria-hidden="true"></i><span><strong>Local probablement libre ici</strong>${echapper(libelleLocal(s.local))}. ${echapper(histoireLocal(s.local))} À vérifier sur place.</span></p>` : ""}
      ${listePoints(s)}
      ${detailsEvaluation(s)}
      <button type="button" class="bouton" data-action="garder"><i class="ph ph-bookmark-simple" aria-hidden="true"></i>Garder ce coin</button>
    </div>
  </li>`).join("");
  animerNouveaux($("suggestions"));
  dessinerMarqueursSuggestions();
  if (etat.selection?.genre === "suggestion") selectionner("suggestion", etat.selection.cle, false);
}

$("suggestions").addEventListener("click", async (e) => {
  const fiche = e.target.closest(".fiche");
  if (!fiche) return;
  const i = Number(fiche.dataset.i);
  if (e.target.closest(".fiche-tete")) selectionner("suggestion", i, true);
  const bouton = e.target.closest('[data-action="garder"]');
  if (bouton) {
    if (bouton.disabled) return;
    bouton.disabled = true;
    const s = etat.suggestions.sites[i];
    try {
      const libelle = s.local ? libelleLocal(s.local) : `Zone ${await adresseProche(s.lat, s.lon)}`;
      garder({ lat: s.lat, lon: s.lon, libelle }, modeProjet() ? { ...s, version: etat.version } : undefined);
    } finally { bouton.disabled = false; }
  }
});

function dessinerMarqueursSuggestions() {
  marqueursSuggestions.forEach((m) => m.remove());
  marqueursSuggestions = (etat.suggestions?.sites ?? []).map((s, i) => {
    const el = pastille("suggestion", String(i + 1), s.population_nette == null
      ? `Emplacement ${i + 1} : note ${noteSur10(s.percentile ?? 0)} sur 10` : `Suggestion ${i + 1} : ${nombre.format(s.population_nette)} clients potentiels`);
    el.setAttribute("aria-current", String(estSelection("suggestion", i)));
    el.addEventListener("click", (e) => { e.stopPropagation(); basculerPanneau(true); montrerOnglet("suggestions"); selectionner("suggestion", i, true); });
    eclore(el, 120 + i * 70);
    return reperer(carte, el, [s.lon, s.lat]);
  });
}

/* ---------- Locaux libres ---------- */

let evaluationsLocaux = [];
async function evaluerLocaux() {
  const locaux = etat.ville?.locaux ?? [];
  $("compte-locaux").textContent = locaux.length;
  if (!locaux.length) {
    $("locaux").innerHTML = "";
    $("locaux-etat").innerHTML = `<div class="vide"><i class="ph ph-storefront" aria-hidden="true"></i><strong>Aucun local libre repéré</strong><p>${echapper((etat.ville?.avertissements || [])[0] || "Les sources publiques ne signalent pas de local vide dans cette ville.")} Testez directement l'adresse d'une annonce avec la recherche.</p></div>`;
    return;
  }
  const version = etat.version;
  afficherSquelettes("locaux", Math.min(5, locaux.length));
  try {
    const resultats = await evaluer(locaux);
    if (version !== etat.version) return;
    evaluationsLocaux = resultats.map((ev, i) => ({ ...ev, local: locaux[i], i }));
    afficherLocaux();
  } catch (erreur) {
    if (version !== etat.version) return;
    $("locaux").innerHTML = "";
    $("locaux-etat").innerHTML = `<div class="message erreur" role="alert"><strong>Le classement des locaux n'a pas abouti.</strong>${echapper(erreur.message)}</div>`;
  }
}

function afficherLocaux() {
  const tries = [...evaluationsLocaux].sort((a, b) => b.percentile - a.percentile);
  $("locaux-etat").innerHTML = "";
  $("locaux").innerHTML = tries.map((ev) => {
    const v = verdict(ev.percentile);
    return `<li class="fiche" data-local="${ev.i}">
      <button type="button" class="fiche-tete">
        <span class="fiche-libelle">${echapper(libelleLocal(ev.local))}</span>
        <span class="fiche-score">${noteSur10(ev.percentile)}<small>/10 · ${MOTS[v.niveau].toLowerCase()}</small></span>
        <span class="fiche-barre" style="width:${Math.max(3, ev.percentile)}%"></span>
        <span class="fiche-meta">${echapper(histoireLocal(ev.local))}</span>
      </button>
    </li>`;
  }).join("");
  animerNouveaux($("locaux"));
}

$("locaux").addEventListener("click", (e) => {
  const fiche = e.target.closest(".fiche");
  if (!fiche) return;
  const l = etat.ville.locaux[Number(fiche.dataset.local)];
  centrer(l.lat, l.lon);
  inspecterLocal(l);
});

// Cases de la légende : chaque genre de lieu s'affiche ou se masque.
function appliquerFiltresCarte() {
  if (!carte.getLayer("concurrents")) return;
  const coches = new Set([...document.querySelectorAll("#filtres-carte input:checked")].map((c) => c.value));
  if (modeProjet()) {
    carte.setFilter("concurrents", coches.has("rivaux") ? null : ["==", ["get", "i"], -1]);
    carte.setLayoutProperty("epiceries", "visibility", "none");
    carte.setLayoutProperty("locaux", "visibility", coches.has("locaux") ? "visible" : "none");
    return;
  }
  const genres = ["restaurant", "fast_food", "cafe"].filter((g) => coches.has(g));
  carte.setFilter("concurrents", ["any", ["in", ["get", "amenity"], ["literal", genres]],
    ...(coches.has("restaurant") ? [["!", ["in", ["get", "amenity"], ["literal", ["fast_food", "cafe"]]]]] : [])]);
  carte.setLayoutProperty("epiceries", "visibility", coches.has("epicerie") ? "visible" : "none");
  carte.setLayoutProperty("locaux", "visibility", coches.has("locaux") ? "visible" : "none");
}
$("filtres-carte").addEventListener("change", appliquerFiltresCarte);

/* ---------- Mon réseau ---------- */

function ajouterAuReseau(ev) {
  if (etat.projet.reseau.length >= 100) { afficherToast("Une recherche compte au plus 100 restaurants."); return; }
  const nom = (ev.libelle || "Mon restaurant").slice(0, 120);
  etat.projet.reseau.push({ id: identifiant(), lat: ev.lat, lon: ev.lon, nom });
  bulle.remove();
  fermerResultat();
  effacerSelection();
  enregistrer();
  afficherReseau();
  dessinerReseau();
  montrerOnglet("reseau");
  afficherToast("Restaurant ajouté à votre réseau. Les scores tiennent maintenant compte de lui.");
  reanalyser(true);
}

function afficherReseau() {
  const reseau = etat.projet.reseau;
  $("compte-reseau").textContent = reseau.length;
  $("reseau-etat").innerHTML = reseau.length ? "" : `<div class="vide">
    <i class="ph ph-storefront" aria-hidden="true"></i>
    <strong>Aucun restaurant à vous</strong>
    <p>Cherchez l'adresse d'un de vos restaurants, puis choisissez « C'est l'un de mes restaurants ».</p>
  </div>`;
  $("reseau").innerHTML = reseau.map((r) => `<li class="ligne-reseau" data-id="${echapper(r.id)}">
    <i class="ph-fill ph-storefront" aria-hidden="true"></i>
    <label class="visuellement-cache" for="nom-${echapper(r.id)}">Nom du restaurant</label>
    <input id="nom-${echapper(r.id)}" type="text" value="${echapper(r.nom)}" maxlength="120" spellcheck="false">
    <button type="button" class="bouton-icone" data-action="voir" aria-label="Voir sur la carte"><i class="ph ph-crosshair" aria-hidden="true"></i></button>
    <button type="button" class="bouton-icone" data-action="retirer" aria-label="Retirer de mon réseau"><i class="ph ph-x" aria-hidden="true"></i></button>
  </li>`).join("");
}

$("reseau").addEventListener("input", (e) => {
  const ligne = e.target.closest(".ligne-reseau");
  if (!ligne) return;
  etat.projet.reseau.find((r) => r.id === ligne.dataset.id).nom = e.target.value.trim() || "Mon restaurant";
  enregistrer();
});
$("reseau").addEventListener("click", (e) => {
  const ligne = e.target.closest(".ligne-reseau");
  if (!ligne) return;
  const i = etat.projet.reseau.findIndex((r) => r.id === ligne.dataset.id);
  const r = etat.projet.reseau[i];
  if (e.target.closest('[data-action="voir"]')) centrer(r.lat, r.lon);
  if (e.target.closest('[data-action="retirer"]')) {
    etat.projet.reseau.splice(i, 1);
    enregistrer(); afficherReseau(); dessinerReseau(); reanalyser(true);
    ($("reseau").querySelectorAll('[data-action="retirer"]')[Math.min(i, etat.projet.reseau.length - 1)] || $("onglet-reseau")).focus({ preventScroll: true });
    afficherToast(`${r.nom} retiré de votre réseau.`, "Annuler", () => {
      if (etat.projet.reseau.length >= 100) { afficherToast("Une recherche compte au plus 100 restaurants."); return; }
      etat.projet.reseau.splice(i, 0, r);
      enregistrer(); afficherReseau(); dessinerReseau(); reanalyser(true);
    });
  }
});

function dessinerReseau() {
  if (!carte.getSource("reseau")) return;
  source(carte, "reseau", { type: "FeatureCollection", features: etat.projet.reseau.map((r) => ({
    type: "Feature", geometry: { type: "Point", coordinates: [r.lon, r.lat] }, properties: { nom: r.nom } })) });
}

/* ---------- Sélection ---------- */

function pastille(genre, texte, etiquette) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = `pastille pastille-${genre}`;
  el.setAttribute("aria-label", etiquette);
  if (genre === "adresse") el.innerHTML = `<i class="ph-fill ph-bookmark-simple" aria-hidden="true"></i>`;
  else el.textContent = texte;
  return el;
}

const estSelection = (genre, cle) => etat.selection?.genre === genre && etat.selection.cle === cle;

function selectionner(genre, cle, centrerCarte) {
  const ev = genre === "adresse" ? etat.evaluations.get(cle) : etat.suggestions?.sites?.[cle];
  const point = genre === "adresse" ? etat.projet.adresses.find((a) => a.id === cle) : ev;
  if (!point) { if (estSelection(genre, cle)) effacerSelection(); return; }
  if (etat.focus) toutReafficher();
  if (etat.selection?.genre === "point") { bulle.remove(); fermerResultat(); etat.apercu = null; }
  etat.selection = { genre, cle };
  marquerSelection();
  dessinerZone(ev ? { ...ev, lat: point.lat, lon: point.lon } : null);
  if (centrerCarte) {
    centrer(point.lat, point.lon);
    const selecteur = genre === "adresse" ? `.fiche[data-id="${CSS.escape(cle)}"]` : `.fiche[data-i="${cle}"]`;
    document.querySelector(selecteur)?.scrollIntoView({ block: "nearest", behavior: mouvementReduit ? "auto" : "smooth" });
  }
}

// Une fiche qui s'ouvre déroule son détail ligne par ligne.
function deplier(f, actif) {
  if (actif && f.getAttribute("aria-current") !== "true") entrer(f.querySelectorAll(".fiche-detail > *"), { pas: 0.05, y: 8, delai: 0.05 });
}

function marquerSelection() {
  document.querySelectorAll("#adresses .fiche").forEach((f) => {
    const actif = estSelection("adresse", f.dataset.id);
    deplier(f, actif);
    f.setAttribute("aria-current", String(actif));
    f.querySelector(".fiche-tete").setAttribute("aria-expanded", String(actif));
  });
  document.querySelectorAll("#suggestions .fiche").forEach((f) => {
    const actif = estSelection("suggestion", Number(f.dataset.i));
    deplier(f, actif);
    f.setAttribute("aria-current", String(actif));
    f.querySelector(".fiche-tete").setAttribute("aria-expanded", String(actif));
  });
  etat.projet.adresses.forEach((a, i) => marqueursAdresses[i]?.pastille.setAttribute("aria-current", String(estSelection("adresse", a.id))));
  marqueursSuggestions.forEach((m, i) => m.pastille.setAttribute("aria-current", String(estSelection("suggestion", i))));
  essais.forEach((e) => e.marqueur.pastille.setAttribute("aria-current", String(estSelection("point", e))));
  majComparateur();
}

function effacerSelection() {
  etat.selection = null;
  etat.apercu = null;
  marquerSelection();
  dessinerZone(null);
}

/* ---------- Onglets ---------- */

const ONGLETS = ["adresses", "locaux", "suggestions", "reseau"];
function montrerOnglet(nom, focus = false) {
  for (const o of ONGLETS) {
    const actif = o === nom;
    $(`onglet-${o}`).setAttribute("aria-selected", String(actif));
    $(`onglet-${o}`).tabIndex = actif ? 0 : -1;
    $(`vue-${o}`).hidden = !actif;
  }
  if (focus) $(`onglet-${nom}`).focus();
  // Téléphone : la rangée d'onglets défile ; l'onglet choisi doit y être entièrement visible.
  const rangee = $("onglets"), onglet = $(`onglet-${nom}`);
  if (onglet.offsetLeft < rangee.scrollLeft || onglet.offsetLeft + onglet.offsetWidth > rangee.scrollLeft + rangee.clientWidth) {
    rangee.scrollTo({ left: Math.max(0, onglet.offsetLeft - 16), behavior: mouvementReduit ? "auto" : "smooth" });
  }
  glisserIndicateur(nom);
  entrer($(`vue-${nom}`).querySelectorAll(":scope > *, .liste > li"), { pas: 0.04, y: 10 });
}
// Le trait sous l'onglet actif glisse jusqu'à lui, avec un ressort.
function glisserIndicateur(nom, instant = false) {
  const onglet = $(`onglet-${nom}`), trait = $("onglets-trait");
  if (!onglet || !trait) return;
  const cible = { transform: `translateX(${onglet.offsetLeft + 6}px)`, width: `${onglet.offsetWidth - 12}px` };
  if (calme || instant) Object.assign(trait.style, cible);
  else M.animate(trait, cible, RESSORT_VIF);
}
$("onglets").addEventListener("click", (e) => {
  const onglet = e.target.closest('[role="tab"]');
  if (onglet) montrerOnglet(onglet.id.replace("onglet-", ""));
});
$("onglets").addEventListener("keydown", (e) => {
  const i = ONGLETS.findIndex((o) => $(`onglet-${o}`).getAttribute("aria-selected") === "true");
  const pas = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (pas) { e.preventDefault(); montrerOnglet(ONGLETS[(i + pas + ONGLETS.length) % ONGLETS.length], true); }
});

/* ---------- Recherche d'adresse ---------- */

let propositions = [], indexActif = -1, minuterieRecherche, numeroRecherche = 0;
const champRecherche = $("recherche-texte"), listeRecherche = $("recherche-liste");

function fermerPropositions() {
  clearTimeout(minuterieRecherche);
  numeroRecherche++;
  propositions = [];
  listeRecherche.hidden = true;
  champRecherche.setAttribute("aria-expanded", "false");
  champRecherche.removeAttribute("aria-activedescendant");
  indexActif = -1;
}
function afficherPropositions() {
  listeRecherche.innerHTML = propositions.length
    ? propositions.map((p, i) => `<li role="option" id="prop-${i}" aria-selected="${i === indexActif}" data-i="${i}">${echapper(p.libelle)}</li>`).join("")
    : `<li class="sans-resultat">Aucune adresse trouvée à ${echapper(etat.ville?.nom || "")}</li>`;
  listeRecherche.hidden = false;
  champRecherche.setAttribute("aria-expanded", "true");
  if (indexActif >= 0) champRecherche.setAttribute("aria-activedescendant", `prop-${indexActif}`);
  else champRecherche.removeAttribute("aria-activedescendant");
}
function choisirProposition(i) {
  if (!etat.ville || listeRecherche.hidden) return;
  const p = propositions[i];
  if (!p) return;
  champRecherche.value = p.libelle;
  fermerPropositions();
  champRecherche.blur();
  centrer(p.lat, p.lon);
  inspecter(p.lat, p.lon, p.libelle);
}

champRecherche.addEventListener("input", () => {
  // Les recherches en cours sont invalidées sans fermer la liste : elle ne clignote pas pendant la frappe.
  clearTimeout(minuterieRecherche);
  const numero = ++numeroRecherche;
  const texte = champRecherche.value.trim();
  if (texte.length < 3) { fermerPropositions(); return; }
  minuterieRecherche = setTimeout(async () => {
    try {
      const trouvees = await chercherAdresses(texte, etat.projet?.ville);
      if (numero !== numeroRecherche || champRecherche.value.trim() !== texte) return;
      propositions = trouvees;
      indexActif = propositions.length ? 0 : -1;
      if (champRecherche.value.trim() === texte) afficherPropositions();
    } catch { if (numero === numeroRecherche) fermerPropositions(); }
  }, 220);
});
champRecherche.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); fermerPropositions(); return; }
  if (listeRecherche.hidden) return;
  if (!propositions.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    indexActif = (indexActif + (e.key === "ArrowDown" ? 1 : -1) + propositions.length) % Math.max(1, propositions.length);
    afficherPropositions();
  }
});
listeRecherche.addEventListener("mousedown", (e) => {
  const option = e.target.closest("[data-i]");
  if (option) { e.preventDefault(); choisirProposition(Number(option.dataset.i)); }
});
champRecherche.addEventListener("blur", fermerPropositions);
$("recherche").addEventListener("submit", (e) => { e.preventDefault(); choisirProposition(Math.max(0, indexActif)); });

/* ---------- Message éphémère ---------- */

let minuterieToast;
function afficherToast(texte, action, rappel) {
  const toast = $("toast");
  toast.innerHTML = `<span>${echapper(texte)}</span>${action ? `<button type="button">${echapper(action)}</button>` : ""}`;
  toast.hidden = false;
  rebondir(toast, { echelle: 0.9, y: 16 });
  toast.querySelector("button")?.addEventListener("click", () => { toast.hidden = true; rappel(); });
  clearTimeout(minuterieToast);
  minuterieToast = setTimeout(() => { toast.hidden = true; }, action ? 7000 : 4000);
}

/* ---------- Colorer la ville : note de chaque carreau, ou habitants ---------- */

let fond = "aucun", fondRetenu = false;
try { fondRetenu = Boolean(localStorage.getItem("terroir.fond")); fond = localStorage.getItem("terroir.fond") || "aucun"; } catch { /* stockage indisponible : rien d'allumé */ }
if (!["aucun", "notes", "habitants"].includes(fond)) fond = "aucun";
const notesEnCache = new Map(); // paramètres d'analyse → carreaux notés, pour rebasculer sans attendre
let numeroNotes = 0;

function parametresNotes() {
  const p = etat.projet, params = new URLSearchParams();
  for (const t of etat.types) params.append("type", t);
  if (p.cuisine) params.append("cuisine", p.cuisine);
  params.set("rayon", p.rayon ?? "aucun");
  params.set("concept", p.concept);
  for (const r of p.reseau) params.append("reseau", `${r.lat},${r.lon}`);
  return params;
}
// Les notes dépendent des réglages (concept, concurrents, réseau) : on les redemande quand ils changent.
async function chargerNotes() {
  if (fond !== "notes" || !etat.ville || !carte.getSource("notes")) return;
  const params = modeProjet() ? requeteProjet() : parametresNotes(), cle = `${modeProjet() ? "projet" : "notes"}:${etat.projet.ville}?${params}`;
  const numero = ++numeroNotes;
  const version = etat.version;
  let carreaux = notesEnCache.get(cle);
  $("legende-notes").classList.remove("en-cours");
  if (!carreaux) {
    $("legende-notes").classList.add("en-cours");
    try {
      carreaux = (await lireJson(`/api/villes/${etat.projet.ville}/${modeProjet() ? "opportunites/carreaux" : "notes"}?${params}`)).carreaux;
    } catch (erreur) {
      if (numero === numeroNotes) afficherToast(`La carte des notes n'a pas pu être calculée : ${erreur.message}`);
      return;
    } finally {
      if (numero === numeroNotes) $("legende-notes").classList.remove("en-cours");
    }
    notesEnCache.set(cle, carreaux);
    if (notesEnCache.size > 12) notesEnCache.delete(notesEnCache.keys().next().value);
  }
  if (numero === numeroNotes && version === etat.version && fond === "notes") source(carte, "notes", carreaux);
}
function appliquerFond() {
  for (const r of document.querySelectorAll('input[name="fond"]')) r.checked = r.value === fond;
  $("legende-notes").hidden = fond !== "notes";
  $("legende-habitants").hidden = fond !== "habitants";
  $("legende-notes-titre").textContent = modeProjet() ? "Note d'opportunité" : etat.projet?.concept === "quartier" ? "Note de quartier" : "Note de passage";
  $("bascule-notes").setAttribute("aria-pressed", String(fond === "notes"));
  if (!carte.getLayer("notes")) return;
  carte.setLayoutProperty("carreaux", "visibility", fond === "habitants" ? "visible" : "none");
  carte.setLayoutProperty("notes", "visibility", fond === "notes" ? "visible" : "none");
  chargerNotes();
}
function changerFond(valeur) {
  numeroNotes++;
  $("legende-notes").classList.remove("en-cours");
  fond = valeur;
  try { localStorage.setItem("terroir.fond", fond); } catch { /* préférence non retenue, sans conséquence */ }
  appliquerFond();
}
$("fond-carte").addEventListener("change", (e) => { if (e.target.name === "fond") changerFond(e.target.value); });
$("bascule-notes").addEventListener("click", () => changerFond(fond === "notes" ? "aucun" : "notes"));

/* ---------- Export des adresses gardées (CSV pour Excel) ---------- */

const STATUTS_EXPORT = { a_etudier: "À étudier", visite: "Visité", retenu: "Retenu", ecarte: "Écarté" };
// Excel en français : séparateur « ; », virgule décimale, BOM UTF-8 pour les accents.
const nombreCsv = (x, decimales = 1) => (x == null || !Number.isFinite(x) ? ""
  : x.toLocaleString("fr-FR", { minimumFractionDigits: decimales, maximumFractionDigits: decimales, useGrouping: false }));
// Un texte saisi qui commence par = + - @ deviendrait une formule dans un tableur : on le neutralise.
const texteCsv = (t) => {
  let s = String(t ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
function exporterAdresses() {
  const adresses = etat.projet.adresses;
  if (!adresses.length) return;
  const score = (a) => etat.evaluations.get(a.id)?.percentile ?? -1;
  const tries = [...adresses].sort((a, b) => (a.statut === "ecarte") - (b.statut === "ecarte") || score(b) - score(a));
  const sur10 = (p) => (p == null ? null : Math.min(9.9, p / 10));
  if (modeProjet()) return exporterProjet(tries, sur10);
  const lignes = [["Adresse", "Note sur 10", "Note de passage", "Note de quartier", `Concurrents à moins de ${zoneConcurrence()} m`,
    "Concurrent le plus proche (m)", "Commerces à 300 m", "Arrêts à 300 m", "Statut", "Vos notes", "Latitude", "Longitude"].map(texteCsv)];
  for (const a of tries) {
    const ev = etat.evaluations.get(a.id);
    lignes.push([texteCsv(a.libelle), nombreCsv(sur10(ev?.percentile)), nombreCsv(sur10(ev?.percentile_passage)),
      nombreCsv(sur10(ev?.percentile_quartier)), String(concurrentsAutour(a.lat, a.lon).length),
      ev?.rayon_vide == null ? "" : String(Math.round(ev.rayon_vide)), String(ev?.activite?.commerce ?? ""),
      String(ev?.activite?.transport ?? ""), texteCsv(STATUTS_EXPORT[a.statut]), texteCsv(a.note), nombreCsv(a.lat, 6), nombreCsv(a.lon, 6)]);
  }
  telechargerCsv(lignes, tries.length);
}
function telechargerCsv(lignes, nombreAdresses) {
  const contenu = "\ufeff" + lignes.map((l) => l.join(";")).join("\r\n") + "\r\n";
  const nom = (etat.projet.nom || "Terroir").replace(/[\\/:*?"<>|]+/g, "-").trim().slice(0, 80) || "Terroir";
  const lien = document.createElement("a");
  lien.href = URL.createObjectURL(new Blob([contenu], { type: "text/csv;charset=utf-8" }));
  lien.download = `${nom} - ${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(lien.href), 2000);
  afficherToast(`${accord(nombreAdresses, "adresse exportée", "adresses exportées")} dans un fichier CSV.`);
}
function exporterProjet(tries, sur10) {
  const rayon = etat.opportunites?.profil?.rayon ?? 500, entier = (x) => (x == null || !Number.isFinite(x) ? "" : String(Math.round(x)));
  const lignes = [["Adresse", "Note sur 10", "Clients potentiels (modèle de Huff)", `Concurrents directs à moins de ${rayon} m`,
    "Concurrent le plus proche (m)", `Habitants à moins de ${rayon} m`, "Statut", "Vos notes", "Latitude", "Longitude"].map(texteCsv)];
  for (const a of tries) {
    const ev = etat.evaluations.get(a.id);
    lignes.push([texteCsv(a.libelle), nombreCsv(sur10(ev?.percentile)), entier(ev?.demande), entier(ev?.concurrents_zone), entier(ev?.plus_proche),
      entier(ev?.habitants_zone), texteCsv(STATUTS_EXPORT[a.statut]), texteCsv(a.note), nombreCsv(a.lat, 6), nombreCsv(a.lon, 6)]);
  }
  telechargerCsv(lignes, tries.length);
}
$("exporter-adresses").addEventListener("click", exporterAdresses);

/* ---------- Carte plein écran ---------- */

// Le panneau se replie pour laisser toute la place à la carte ; il revient d'un clic.
function basculerPanneau(ouvrir) {
  const app = document.querySelector(".app");
  const ouvert = ouvrir ?? app.classList.contains("plein");
  app.classList.toggle("plein", !ouvert);
  const b = $("bascule-panneau");
  if (!ouvert && !mobile() && $("panneau")?.contains(document.activeElement)) b.focus({ preventScroll: true });
  b.setAttribute("aria-expanded", String(ouvert));
  b.querySelector("span").textContent = ouvert ? "Carte seule" : "Ma recherche";
  b.querySelector("i").className = `ph ${ouvert ? "ph-arrows-out" : "ph-sidebar-simple"}`;
  if (ouvert) glisserIndicateur(ONGLETS.find((o) => $(`onglet-${o}`)?.getAttribute("aria-selected") === "true"), true);
}
$("bascule-panneau").addEventListener("click", () => basculerPanneau());
if (new URLSearchParams(location.search).get("vue") === "carte") basculerPanneau(false);

/* ---------- Légende repliable et raccourcis clavier ---------- */

$("legende-tete").addEventListener("click", (e) => {
  const ouvert = e.currentTarget.getAttribute("aria-expanded") !== "true";
  e.currentTarget.setAttribute("aria-expanded", String(ouvert));
  $("legende-corps").hidden = !ouvert;
  if (ouvert) entrer($("legende-corps").children, { pas: 0.04, y: 6 });
});

// « / » : chercher une adresse. Échap : refermer le classement, puis la fiche.
addEventListener("keydown", (e) => {
  // Un curseur (zone des concurrents) ne doit pas bloquer Échap : seuls les champs de saisie le gardent.
  if (e.target.closest?.('input:not([type="range"]), textarea, select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "/") { e.preventDefault(); champRecherche.focus(); }
  else if (e.key === "Escape") {
    if (!$("comparateur-corps").hidden) ouvrirComparateur(false);
    else if (bulle.isOpen()) bulle.remove();
    else if (etat.focus) toutReafficher();
    else if (etat.selection?.genre === "point") { fermerResultat(); effacerSelection(); }
  }
});

/* ---------- Lieu cliqué : ses concurrents proches, le reste estompé ---------- */

const typeResto = (c) => [LIBELLES_TYPES[c.amenity] || c.amenity, ...(c.cuisines || []).slice(0, 2).map(nomCuisine)].join(", ");
const lieuResto = (c) => ({ genre: "resto", donnee: c, lat: c.lat, lon: c.lon, nom: c.nom || "Établissement sans nom", type: typeResto(c) });
const lieuEpicerie = (e) => ({ genre: "epicerie", donnee: e, lat: e.lat, lon: e.lon, nom: e.nom || "Épicerie", type: "Épicerie, supérette" });
const lieuRival = (c) => ({ genre: "rival", donnee: c, lat: c.lat, lon: c.lon, nom: c.nom || etat.opportunites?.profil?.libelle || "Concurrent",
  type: etat.opportunites?.profil?.libelle || "Concurrent" });
const lieuLocal = (l) => ({ genre: "local", donnee: l, lat: l.lat, lon: l.lon, nom: libelleLocal(l), type: "Local probablement libre", info: histoireLocal(l) });

// Le lieu sous le curseur, avec quelques pixels de marge pour viser facilement un petit point.
function lieuSous(pt) {
  const boite = [[pt.x - 6, pt.y - 6], [pt.x + 6, pt.y + 6]];
  const couches = ["lieu", "voisins", "locaux", "concurrents", "epiceries"]
    .filter((id) => carte.getLayer(id) && carte.getLayoutProperty(id, "visibility") !== "none");
  // Plusieurs lieux dans la marge : on prend le plus proche du curseur, pas le premier dessiné.
  const proximite = (f) => { const q = carte.project(f.geometry.coordinates); return Math.hypot(q.x - pt.x, q.y - pt.y); };
  const trouves = carte.queryRenderedFeatures(boite, { layers: couches }).sort((a, b) => proximite(a) - proximite(b));
  for (const f of trouves) {
    const i = f.properties.i, v = etat.ville;
    if (f.layer.id === "lieu" && etat.focus) return etat.focus.lieu;
    if (f.layer.id === "voisins" && etat.focus?.voisins[i]) {
      const voisin = etat.focus.voisins[i];
      return voisin.genre === "epicerie" ? lieuEpicerie(voisin.c) : voisin.genre === "rival" ? lieuRival(voisin.c) : lieuResto(voisin.c);
    }
    if (f.layer.id === "locaux" && v.locaux?.[i]) return lieuLocal(v.locaux[i]);
    if (f.layer.id === "concurrents" && modeProjet()) { const c = etat.opportunites?.concurrents?.[i]; if (c) return lieuRival(c); continue; }
    if (f.layer.id === "concurrents" && v.concurrents[i]) return lieuResto(v.concurrents[i]);
    if (f.layer.id === "epiceries" && v.epiceries?.[i]) return lieuEpicerie(v.epiceries[i]);
  }
  return null;
}

// Concurrents d'un lieu dans la zone réglée : les restaurants comparables (ou les autres épiceries), du plus proche au plus loin.
function voisinsDe(lieu) {
  const r = zoneConcurrence(), epicerie = lieu.genre === "epicerie" && !modeProjet();
  const genre = epicerie ? "epicerie" : modeProjet() ? "rival" : "resto";
  return (epicerie ? etat.ville.epiceries || [] : modeProjet() ? etat.opportunites?.concurrents || [] : comparables())
    .filter((c) => c !== lieu.donnee)
    .map((c) => ({ c, genre, d: distanceM(lieu.lat, lieu.lon, c.lat, c.lon) }))
    .filter((x) => x.d <= r)
    .sort((a, b) => a.d - b.d);
}

// Tout ce qui n'est pas le lieu ni ses concurrents passe au second plan ; les valeurs d'origine sont rendues ensuite.
const ATTENUES = [["concurrents", "circle-opacity"], ["concurrents", "circle-stroke-opacity"], ["epiceries", "circle-opacity"],
  ["epiceries", "circle-stroke-opacity"], ["locaux", "icon-opacity"]];
let opacitesOrigine = null;
function attenuer(oui) {
  if (oui && !opacitesOrigine) {
    opacitesOrigine = ATTENUES.map(([c, p]) => carte.getPaintProperty(c, p));
    ATTENUES.forEach(([c, p]) => carte.setPaintProperty(c, p, 0.12));
  } else if (!oui && opacitesOrigine) {
    ATTENUES.forEach(([c, p], k) => carte.setPaintProperty(c, p, opacitesOrigine[k]));
    opacitesOrigine = null;
  }
  carte.getContainer().classList.toggle("focus", oui);
}

function dessinerFocus() {
  const f = etat.focus;
  if (!f || !carte.getSource("voisins")) return;
  source(carte, "cellule", vide);
  source(carte, "comptes", vide);
  source(carte, "zone", cercle(f.lieu.lat, f.lieu.lon, zoneConcurrence()));
  source(carte, "voisins", { type: "FeatureCollection", features: f.voisins.map((x, i) => ({ type: "Feature",
    geometry: { type: "Point", coordinates: [x.c.lon, x.c.lat] }, properties: { i, amenity: x.genre === "epicerie" ? "epicerie" : x.c.amenity } })) });
  source(carte, "lieu", { type: "Feature", geometry: { type: "Point", coordinates: [f.lieu.lon, f.lieu.lat] }, properties: {} });
}

function phraseVoisins(lieu, n) {
  const zone = metres(zoneConcurrence());
  if (lieu.genre === "epicerie") return n ? `<strong>${nombre.format(n)}</strong> ${n > 1 ? "autres épiceries" : "autre épicerie"} à moins de ${zone}` : `Aucune autre épicerie à moins de ${zone}`;
  return n ? `<strong>${nombre.format(n)}</strong> ${n > 1 ? "concurrents" : "concurrent"} à moins de ${zone}` : `Aucun concurrent à moins de ${zone}`;
}
const MAX_VOISINS = 6;
function listeVoisins(voisins) {
  const lignes = voisins.slice(0, MAX_VOISINS).map((x, i) => {
    const couleur = x.genre === "epicerie" ? COULEURS_LIEUX.epicerie : COULEURS_LIEUX[x.c.amenity] || COULEURS_LIEUX.restaurant;
    return `<li><button type="button" class="voisin" data-i="${i}"><span class="voisin-point" style="background:${couleur}"></span>
      <span class="voisin-nom">${echapper(x.c.nom || "Sans nom")}<small>${echapper(x.genre === "epicerie" ? "Épicerie" : x.genre === "rival" ? etat.opportunites?.profil?.libelle || "Concurrent" : typeResto(x.c))}</small></span>
      <span class="voisin-distance">${metres(x.d)}</span></button></li>`;
  });
  if (voisins.length > MAX_VOISINS) lignes.push(`<li class="voisins-plus">et ${nombre.format(voisins.length - MAX_VOISINS)} autres, entourés sur la carte</li>`);
  return lignes.join("");
}

function contenuFocus() {
  const { lieu, voisins } = etat.focus;
  const div = document.createElement("div");
  div.className = "eval eval-focus";
  div.innerHTML = `<p class="eval-titre">${echapper(lieu.nom)}</p>
    <p class="focus-type">${echapper(lieu.type)}</p>
    ${lieu.info ? `<p class="local-info"><i class="ph ph-storefront" aria-hidden="true"></i><span><strong>Local probablement libre</strong>${echapper(lieu.info)} À vérifier sur place.</span></p>` : ""}
    <p class="focus-compte" data-focus-compte>${phraseVoisins(lieu, voisins.length)}</p>
    <label class="critere-zone"><span>Zone des concurrents</span><input type="range" min="200" max="2000" step="100" value="${zoneConcurrence()}" aria-valuetext="${metres(zoneConcurrence())}" data-zone><output>${metres(zoneConcurrence())}</output></label>
    ${voisins.length ? `<ol class="voisins" data-focus-liste>${listeVoisins(voisins)}</ol>` : `<ol class="voisins" data-focus-liste></ol>`}
    <div class="eval-actions">
      <button type="button" class="bouton" data-action="noter"><i class="ph ph-target" aria-hidden="true"></i>${lieu.genre === "local" ? "Noter ce local" : "Noter cet emplacement"}</button>
      <button type="button" class="bouton-lien" data-action="tout"><i class="ph ph-arrows-out-simple" aria-hidden="true"></i>Tout réafficher</button>
    </div>`;
  div.querySelector('[data-action="noter"]').addEventListener("click", noterLieu);
  div.querySelector('[data-action="tout"]').addEventListener("click", toutReafficher);
  return div;
}

function focusLieu(lieu) {
  if (etat.selection) effacerSelection();
  etat.focus = { lieu, voisins: voisinsDe(lieu) };
  $("astuce").hidden = true;
  attenuer(true);
  dessinerFocus();
  if (!mobile()) { bulle.setLngLat([lieu.lon, lieu.lat]); if (!bulle.isOpen()) bulle.addTo(carte); }
  montrerResultat(contenuFocus());
}
// La zone ou les filtres changent : la liste et les anneaux suivent, sans refaire la fiche (le curseur garde la main).
function rafraichirFocus() {
  const f = etat.focus;
  if (!f || !etat.ville) return;
  f.voisins = voisinsDe(f.lieu);
  dessinerFocus();
  document.querySelectorAll("[data-focus-compte]").forEach((el) => { el.innerHTML = phraseVoisins(f.lieu, f.voisins.length); });
  document.querySelectorAll("[data-focus-liste]").forEach((el) => { el.innerHTML = listeVoisins(f.voisins); });
}
function quitterFocus() {
  if (!etat.focus) return;
  etat.focus = null;
  attenuer(false);
  for (const id of ["voisins", "lieu", "zone"]) source(carte, id, vide);
}
function toutReafficher() {
  quitterFocus();
  bulle.remove();
  fermerResultat();
}
// « Noter » : comme avant, on évalue l'emplacement du lieu (avec l'histoire du local s'il s'agit d'un local libre).
function noterLieu() {
  const lieu = etat.focus?.lieu;
  if (!lieu) return;
  quitterFocus();
  if (lieu.genre === "local") inspecterLocal(lieu.donnee);
  else inspecter(lieu.lat, lieu.lon);
}
// Un concurrent de la liste : on passe à lui, et la carte le suit.
document.addEventListener("click", (e) => {
  const bouton = e.target.closest(".voisin");
  const voisin = bouton && etat.focus?.voisins[Number(bouton.dataset.i)];
  if (!voisin) return;
  focusLieu(voisin.genre === "epicerie" ? lieuEpicerie(voisin.c) : lieuResto(voisin.c));
  centrer(voisin.c.lat, voisin.c.lon);
});

/* ---------- Votre projet : description, compréhension, modification ---------- */

let catalogue = null;
const catalogueCharge = lireJson("/api/activites").then((c) => { catalogue = c; return c; }).catch(() => null);
const libelleActivite = (cle) => catalogue?.activites?.find((a) => a.cle === cle)?.libelle || etat.opportunites?.profil?.libelle || cle;
function afficherProjet() {
  const p = etat.projet, projet = modeProjet(), profil = etat.opportunites?.profil;
  $("projet-carte").classList.toggle("vide", !projet);
  $("projet-description").textContent = p.description
    || (projet ? "" : "Décrivez ce que vous voulez ouvrir : boulangerie, coiffeur, restaurant japonais… Terroir vous montre où l'installer.");
  $("projet-puces").innerHTML = (projet ? pucesProjet(p, profil?.libelle || libelleActivite(p.activite)) : []).map((t) => `<li>${echapper(t)}</li>`).join("");
  $("projet-avertissement").hidden = !profil?.avertissement;
  $("projet-avertissement").textContent = profil?.avertissement || "";
  $("projet-modifier").textContent = projet ? "Modifier" : "Décrire mon projet";
  $("concept-champ").hidden = projet;
  $("concurrence").hidden = projet;
  $("onglet-reseau").hidden = projet;
  $("onglet-suggestions").textContent = projet ? "Où ouvrir" : "Meilleurs coins";
  document.querySelectorAll(".filtre-resto").forEach((el) => { el.hidden = projet; });
  $("filtre-rivaux").hidden = !projet;
  $("libelle-rivaux").textContent = profil ? `${profil.libelle} (concurrents)` : "Concurrents";
  $("legende-reseau").hidden = projet;
  $("legende-cellule").hidden = !projet;
  $("astuce-texte").textContent = projet ? "Cliquez sur la carte pour noter un endroit, ou sur un concurrent pour voir ceux qui l'entourent."
    : "Cliquez sur la carte pour noter un endroit, ou sur un restaurant pour voir ses concurrents.";
  glisserIndicateur(ONGLETS.find((o) => $(`onglet-${o}`)?.getAttribute("aria-selected") === "true"), true);
}
function ouvrirEditeurProjet(ouvrir) {
  $("projet-editeur").hidden = !ouvrir;
  $("projet-modifier").setAttribute("aria-expanded", String(ouvrir));
  if (!ouvrir) return;
  $("projet-texte").value = etat.projet.description || "";
  $("projet-comprehension").textContent = "";
  $("projet-texte").focus();
}
$("projet-modifier").addEventListener("click", () => ouvrirEditeurProjet($("projet-editeur").hidden));
$("projet-annuler").addEventListener("click", () => { ouvrirEditeurProjet(false); $("projet-modifier").focus(); });

// Compréhension en direct : on montre ce que Terroir a compris avant de lancer le calcul.
let minuterieAnalyseTexte, numeroAnalyseTexte = 0;
$("projet-texte").addEventListener("input", () => {
  clearTimeout(minuterieAnalyseTexte);
  const numero = ++numeroAnalyseTexte, texte = $("projet-texte").value.trim();
  if (texte.length < 4) { $("projet-comprehension").textContent = ""; return; }
  minuterieAnalyseTexte = setTimeout(async () => {
    try {
      const r = await analyserProjet(texte);
      if (numero !== numeroAnalyseTexte) return;
      $("projet-comprehension").innerHTML = htmlCompris(r);
    } catch { /* l'analyse finale, au clic, dira l'erreur */ }
  }, 350);
});
function appliquerAnalyse(texte, r) {
  // Un nom donné automatiquement (« Boulangerie à Mulhouse », « Recherche Mulhouse ») suit le nouveau projet ; un nom choisi reste.
  const ville = etat.ville?.nom || "", nom = etat.projet.nom;
  const automatique = nom === `Recherche ${ville}` || (etat.projet.activite && nom === `${libelleActivite(etat.projet.activite)} à ${ville}`);
  Object.assign(etat.projet, { description: texte.slice(0, 500), activite: r.activite, cuisine: (r.cuisine || []).join(",").slice(0, 60),
    clientele: (r.clientele || []).slice(0, 5), gamme: r.gamme || "", lieu: r.lieu || "" });
  if (automatique && ville) {
    etat.projet.nom = `${r.libelle || libelleActivite(r.activite)} à ${ville}`;
    $("nom-projet").value = etat.projet.nom;
    document.title = `${etat.projet.nom} · Terroir`;
  }
  etat.opportunites = null;
  notesEnCache.clear();
  ouvrirEditeurProjet(false);
  afficherProjet();
  enregistrer();
  appliquerFiltresCarte();
  dessinerConcurrents();
  basculerPanneau(true);
  montrerOnglet("suggestions");
  reanalyser(true);
}
$("projet-comprehension").addEventListener("click", (e) => {
  const bouton = e.target.closest("[data-activite]");
  if (bouton) appliquerAnalyse($("projet-texte").value.trim(), { activite: bouton.dataset.activite });
});
$("projet-editeur").addEventListener("submit", async (e) => {
  e.preventDefault();
  const texte = $("projet-texte").value.trim(), bouton = $("projet-valider");
  if (!texte) { $("projet-comprehension").textContent = "Décrivez votre activité en une phrase, par exemple « une boulangerie artisanale »."; return; }
  if (bouton.disabled) return;
  bouton.disabled = true;
  clearTimeout(minuterieAnalyseTexte);
  numeroAnalyseTexte++;
  try {
    const r = await analyserProjet(texte);
    if (r.activite) appliquerAnalyse(texte, r);
    else $("projet-comprehension").innerHTML = htmlCompris(r);
  } catch (erreur) {
    $("projet-comprehension").textContent = `L'analyse n'a pas abouti : ${erreur.message} Réessayez dans un instant.`;
  } finally { bouton.disabled = false; }
});
catalogueCharge.then(() => { if (etat.projet) afficherProjet(); });

/* ---------- Démarrage ---------- */

$("rayon-val").textContent = metres(Number($("rayon").value));
$("ecart-val").textContent = metres(Number($("ecart").value));
// Entrée de l'interface : le panneau se compose de haut en bas, puis la recherche et la légende sur la carte.
entrer(".panneau > [data-entree]", { pas: 0.07 });
entrer([".recherche", ".outils-haut", ".legende"].map((x) => document.querySelector(x)), { delai: 0.35, pas: 0.12, y: -10 });
glisserIndicateur("adresses", true);
document.fonts?.ready.then(() => glisserIndicateur(ONGLETS.find((o) => $(`onglet-${o}`)?.getAttribute("aria-selected") === "true"), true));
addEventListener("resize", () => glisserIndicateur(ONGLETS.find((o) => $(`onglet-${o}`)?.getAttribute("aria-selected") === "true"), true));
matchMedia("(max-width: 899px)").addEventListener("change", () => {
  if (!etat.projet) return;
  if (etat.selection?.genre === "point") ouvrirEssai(etat.selection.cle);
  else if (etat.focus) focusLieu(etat.focus.lieu);
  else fermerResultat();
});
ouvrirProjet();
