// Accueil : décrire son projet (ou tester une adresse), essayer Mulhouse sur la carte, retrouver ses recherches.
"use strict";

const $ = (id) => document.getElementById(id);
const sur10 = (p) => Math.min(9.9, p / 10).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const MOTS = { 4: "Très bon emplacement", 3: "Bon emplacement", 2: "Emplacement moyen", 1: "Emplacement faible" };

/* ---------- Propositions sous un champ (combobox) : adresses et villes, ou villes seules ---------- */

// Géoplateforme de l'IGN : adresses, rues et communes dans les mêmes résultats ; « municipality » pour les communes seules.
async function chercher(texte, type = "") {
  const r = await lireJson(`https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(texte)}&limit=6&autocomplete=1${type ? `&type=${type}` : ""}`);
  return (r.features || []).map((f) => {
    const p = f.properties, ville = p.type === "municipality";
    return { libelle: ville ? `${p.city} (${p.citycode.slice(0, 2)})` : p.label, ville, commune: p.citycode, nomVille: p.city,
      lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
  });
}
const chercherVilles = (texte) => chercher(texte, "municipality");

// Les recherches en cours sont invalidées sans fermer la liste : elle ne clignote pas pendant la frappe.
// Les propositions affichées restent celles de leur texte : Entrée relance la recherche si le texte a changé.
function combobox(champ, liste, chercherTexte, choisir) {
  const c = { propositions: [], texte: "", actif: -1 };
  let minuterie, numero = 0;
  const montrer = () => {
    liste.innerHTML = c.propositions.length
      ? c.propositions.map((p, i) => `<li role="option" id="${liste.id}-${i}" data-i="${i}" aria-selected="${i === c.actif}"><span class="type">${p.ville ? "Ville" : "Adresse"}</span>${echapper(p.libelle)}</li>`).join("")
      : `<li class="sans-resultat">Aucun résultat</li>`;
    liste.hidden = false;
    champ.setAttribute("aria-expanded", "true");
    if (c.actif >= 0) champ.setAttribute("aria-activedescendant", `${liste.id}-${c.actif}`);
    else champ.removeAttribute("aria-activedescendant");
  };
  c.fermer = () => {
    clearTimeout(minuterie);
    numero++;
    liste.hidden = true;
    champ.setAttribute("aria-expanded", "false");
    champ.removeAttribute("aria-activedescendant");
    c.actif = -1;
  };
  champ.addEventListener("input", () => {
    clearTimeout(minuterie);
    const n = ++numero, texte = champ.value.trim();
    if (texte.length < 2) { c.fermer(); Object.assign(c, { propositions: [], texte: "" }); return; }
    minuterie = setTimeout(async () => {
      try {
        const trouvees = await chercherTexte(texte);
        if (n !== numero || champ.value.trim() !== texte) return;
        Object.assign(c, { propositions: trouvees, texte, actif: trouvees.length ? 0 : -1 });
        montrer();
      } catch { if (n === numero) c.fermer(); }
    }, 200);
  });
  champ.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); c.fermer(); return; }
    if (liste.hidden || !c.propositions.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      c.actif = (c.actif + (e.key === "ArrowDown" ? 1 : -1) + c.propositions.length) % c.propositions.length;
      montrer();
    }
  });
  champ.addEventListener("blur", () => { const actif = c.actif; c.fermer(); c.actif = actif; });
  liste.addEventListener("mousedown", (e) => {
    const option = e.target.closest("[data-i]");
    if (option) { e.preventDefault(); choisir(c.propositions[Number(option.dataset.i)]); }
  });
  // Entrée sans choisir dans la liste : la proposition en surbrillance, sinon la première pour le texte actuel.
  // undefined : une frappe plus récente a pris la main ; null : rien trouvé.
  c.choix = async () => {
    clearTimeout(minuterie);
    const n = ++numero, texte = champ.value.trim();
    if (c.texte !== texte) {
      try {
        const trouvees = await chercherTexte(texte);
        if (n !== numero || champ.value.trim() !== texte) return undefined;
        Object.assign(c, { propositions: trouvees, texte, actif: 0 });
      } catch {
        if (n !== numero) return undefined;
        c.propositions = [];
      }
    }
    return c.propositions[Math.max(0, c.actif)] || null;
  };
  return c;
}

/* ---------- Décrire son projet : Terroir lit la phrase, puis cherche où ouvrir ---------- */

const texteProjet = $("projet-texte"), champVille = $("ville-texte");
let analyse = null, minuterieAnalyse, numeroAnalyse = 0, villeChoisie = null, villeAuto = false, activiteChoisie = null;

const villes = combobox(champVille, $("ville-liste"), (texte) => chercherVilles(texte), (choix) => { villes.fermer(); choisirVille(choix); });
function choisirVille(choix, auto = false) {
  villeChoisie = choix;
  villeAuto = auto;
  champVille.value = choix.libelle;
  $("projet-etat").textContent = "";
}
champVille.addEventListener("input", () => { villeChoisie = null; villeAuto = false; $("projet-etat").textContent = ""; });

async function analyser(texte) {
  if (analyse?.texte !== texte) analyse = { texte, r: await analyserProjet(texte) };
  return analyse.r;
}
// Une activité choisie parmi les propositions l'emporte sur la lecture de la phrase.
function montrerCompris(r) {
  $("projet-compris").innerHTML = htmlCompris(activiteChoisie ? { ...r, activite: activiteChoisie.cle, libelle: activiteChoisie.libelle, avertissement: null } : r);
}
// Une ville lue dans la phrase n'est retenue que si la commune trouvée porte ce nom (« à 5 minutes de la gare » n'en est pas une).
const simplifier = (t) => String(t || "").normalize("NFD").replace(/[^a-z]/gi, "").toLowerCase();
async function communeNommee(nom) {
  const [trouvee] = await chercherVilles(nom).catch(() => []);
  return trouvee && simplifier(nom).startsWith(simplifier(trouvee.nomVille)) ? trouvee : null;
}
// La ville écrite dans la phrase (« … à Strasbourg ») remplit le champ Ville, sauf si on l'a déjà choisie soi-même.
async function villeDuTexte(nom) {
  const libre = () => !champVille.value.trim() || villeAuto;
  if (!nom || !libre()) return;
  const trouvee = await communeNommee(nom);
  if (trouvee && libre()) choisirVille(trouvee, true);
}

texteProjet.addEventListener("input", () => {
  $("projet-boite").classList.toggle("rempli", texteProjet.value.length > 0);
  $("projet-etat").textContent = "";
  activiteChoisie = null;
  clearTimeout(minuterieAnalyse);
  const numero = ++numeroAnalyse, texte = texteProjet.value.trim();
  if (texte.length < 3) { $("projet-compris").innerHTML = ""; return; }
  minuterieAnalyse = setTimeout(async () => {
    try {
      const r = await analyser(texte);
      if (numero !== numeroAnalyse) return;
      montrerCompris(r);
      villeDuTexte(r.ville);
    } catch { /* l'envoi dira l'erreur */ }
  }, 300);
});
// Entrée envoie, Maj+Entrée va à la ligne.
texteProjet.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("projet-form").requestSubmit(); }
});
$("projet-compris").addEventListener("click", (e) => {
  const bouton = e.target.closest("[data-activite]");
  if (!bouton) return;
  activiteChoisie = { cle: bouton.dataset.activite, libelle: bouton.dataset.libelle };
  montrerCompris(analyse?.r || {});
  (champVille.value.trim() ? $("projet-bouton") : champVille).focus();
});

function rendreBoutonProjet() {
  $("projet-bouton").disabled = false;
  $("projet-bouton-texte").textContent = "Trouver où ouvrir";
}
$("projet-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const bouton = $("projet-bouton"), etatProjet = $("projet-etat");
  if (bouton.disabled) return;
  const texte = texteProjet.value.trim();
  if (!texte) { etatProjet.textContent = "Décrivez ce que vous voulez ouvrir, par exemple « une boulangerie artisanale »."; texteProjet.focus(); return; }
  bouton.disabled = true;
  $("projet-bouton-texte").textContent = "Un instant…";
  clearTimeout(minuterieAnalyse);
  numeroAnalyse++;
  try {
    const r = await analyser(texte);
    montrerCompris(r);
    const activite = activiteChoisie || (r.activite && { cle: r.activite, libelle: r.libelle });
    if (!activite) { etatProjet.textContent = "Choisissez l'activité la plus proche ci-dessus, ou nommez le commerce."; return rendreBoutonProjet(); }
    let ville = villeChoisie;
    if (!ville && champVille.value.trim()) ville = await villes.choix();
    if (!ville && r.ville) ville = await communeNommee(r.ville);
    if (!ville) { etatProjet.textContent = "Dans quelle ville\u00a0? Tapez le nom de la commune."; champVille.focus(); return rendreBoutonProjet(); }
    choisirVille(ville, villeAuto);
    $("projet-bouton-texte").textContent = "Ouverture…";
    const projet = await creerProjet(ville.commune, `${activite.libelle} à ${ville.nomVille}`, {
      description: texte.slice(0, 500), activite: activite.cle, cuisine: activiteChoisie ? "" : (r.cuisine || []).join(",").slice(0, 60),
      clientele: (r.clientele || []).slice(0, 5), gamme: r.gamme || "", lieu: r.lieu || "" });
    // Sans « vue=carte » : la liste « Où ouvrir » reste visible à côté de la carte.
    location.href = `app.html?projet=${projet.id}`;
  } catch (erreur) {
    etatProjet.textContent = `La recherche n'a pas pu être lancée : ${erreur.message} Réessayez dans un instant.`;
    rendreBoutonProjet();
  }
});

/* ---------- Tester une adresse précise : la carte s'ouvre sur le point noté ---------- */

const champ = $("lanceur-texte"), boite = $("lanceur-champ");
// Les fonctions sont relues à chaque appel : les tests peuvent les remplacer.
const adresses = combobox(champ, $("lanceur-liste"), (texte) => chercher(texte), (choix) => lancer(choix));
champ.addEventListener("input", () => {
  boite.classList.toggle("rempli", champ.value.length > 0);
  $("lanceur-etat").textContent = "";
});
$("montrer-adresse").addEventListener("click", () => {
  const ouvrir = $("lanceur").hidden;
  $("lanceur").hidden = !ouvrir;
  $("montrer-adresse").setAttribute("aria-expanded", String(ouvrir));
  if (ouvrir) { rebondir($("lanceur"), { y: 6 }); champ.focus(); }
});
$("lanceur").addEventListener("submit", async (e) => {
  e.preventDefault();
  if ($("lanceur-bouton").disabled) return;
  if (!champ.value.trim()) { $("lanceur-etat").textContent = "Tapez l'adresse d'un local ou le nom d'une commune."; champ.focus(); return; }
  const choix = await adresses.choix();
  if (choix === undefined) return;
  if (!choix) { $("lanceur-etat").textContent = "Rien trouvé pour cette recherche. Vérifiez l'orthographe."; return; }
  lancer(choix);
});

// Une adresse s'ouvre sur la carte et y est testée tout de suite ; une ville s'ouvre en entier.
async function lancer(choix) {
  if (!choix || $("lanceur-bouton").disabled) return;
  adresses.fermer();
  champ.value = choix.libelle;
  boite.classList.add("rempli");
  const bouton = $("lanceur-bouton");
  bouton.disabled = true;
  champ.disabled = true;
  $("lanceur-bouton-texte").textContent = "Ouverture…";
  try {
    const projet = await creerProjet(choix.commune, `Recherche ${choix.nomVille}`);
    const point = choix.ville ? "" : `#point=${choix.lat},${choix.lon},${encodeURIComponent(choix.libelle.slice(0, 200))}`;
    location.href = `app.html?projet=${projet.id}&vue=carte${point}`;
  } catch (erreur) {
    bouton.disabled = false;
    champ.disabled = false;
    $("lanceur-bouton-texte").textContent = "Tester une adresse";
    $("lanceur-etat").textContent = `La recherche n'a pas pu être créée : ${erreur.message}`;
  }
}
// Retour arrière depuis la carte : la page revient du cache, les boutons doivent être rendus.
addEventListener("pageshow", (e) => {
  if (!e.persisted) return;
  $("lanceur-bouton").disabled = false;
  champ.disabled = false;
  $("lanceur-bouton-texte").textContent = "Tester une adresse";
  $("fiche-ouvrir").disabled = false;
  rendreBoutonProjet();
});

// Exemples qui défilent dans le champ vide (d'après « Placeholders And Vanish Input », 21st.dev) :
// un seul tour, et rien ne bouge tant que le champ a le focus.
const EXEMPLES = ["Une boulangerie artisanale près des écoles", "Un restaurant japonais pas cher pour étudiants", "Un salon de coiffure",
  "Une pharmacie", "Une salle de sport", "Une cave à vin haut de gamme"];
let indexExemple = -1, tours = 0;
function changerExemple() {
  const el = $("projet-exemple");
  indexExemple = (indexExemple + 1) % EXEMPLES.length;
  const texte = EXEMPLES[indexExemple];
  if (!el.textContent) { el.textContent = texte; return; }
  M.animate(el, { opacity: [1, 0], transform: ["translateY(0px)", "translateY(-12px)"] }, { duration: 0.22, ease: "easeIn" }).finished.then(() => {
    el.textContent = texte;
    M.animate(el, { opacity: [0, 1], transform: ["translateY(10px)", "translateY(0px)"] }, { duration: 0.4, ease: SORTIE });
  });
}
if (!calme) {
  texteProjet.placeholder = "";
  changerExemple();
  const exemples = setInterval(() => {
    if (texteProjet.value || document.activeElement === texteProjet || document.visibilityState !== "visible") return;
    if (tours >= EXEMPLES.length) return;
    tours++;
    changerExemple();
    if (tours >= EXEMPLES.length) clearInterval(exemples);
  }, 3000);
}

/* ---------- La planche : Mulhouse, de vraies notes, et chaque clic en donne une nouvelle ---------- */

const DEMO = { code: "68224", nom: "Mulhouse" };
let carteDemo = null, ficheCourante = null, numeroDemo = 0;
const coordonnee = (v, plus, moins) => `${Math.abs(v).toLocaleString("fr-FR", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}° ${v >= 0 ? plus : moins}`;
const evaluerDemo = (points) => envoyerJson(`/api/villes/${DEMO.code}/evaluer`, "POST", { points, concept: "passage", rayon: 1000, reseau: [] });

function poserPastille(point, delai = 0) {
  const el = document.createElement("span");
  el.className = "pastille pastille-essai";
  el.setAttribute("aria-hidden", "true");
  if (point.percentile != null) noter(el, point.percentile);
  el.marqueur = reperer(carteDemo, el, [point.lon, point.lat]);
  eclore(el, delai);
  return el;
}
function noter(el, percentile) {
  el.dataset.niveau = verdict(percentile).niveau;
  el.textContent = sur10(percentile);
}

function cercle(lat, lon, rayon) {
  const dLat = rayon / 111320, dLon = rayon / (111320 * Math.cos((lat * Math.PI) / 180));
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [Array.from({ length: 65 }, (_, i) =>
    [lon + dLon * Math.cos((i / 64) * 2 * Math.PI), lat + dLat * Math.sin((i / 64) * 2 * Math.PI)])] } };
}

function montrerFiche(point) {
  ficheCourante = point;
  const a = point.activite || {};
  $("fiche-lieu").textContent = point.libelle || "Recherche de l'adresse…";
  $("fiche-mot").textContent = MOTS[verdict(point.percentile).niveau];
  $("fiche-detail").textContent = `${accord(a.commerce ?? 0, "commerce")} et ${accord(a.transport ?? 0, "arrêt")} de tram ou de bus à moins de 300 m.`
    + (point.dans_commune === false ? ` Hors de ${DEMO.nom} : comparé quand même à la ville.` : "");
  $("planche-coordonnees").textContent = `${coordonnee(point.lat, "N", "S")} · ${coordonnee(point.lon, "E", "O")}`;
  const fiche = $("fiche-demo");
  if (fiche.hidden) { fiche.hidden = false; rebondir(fiche, { echelle: 0.95, y: 14 }); }
  compter($("fiche-note"), point.percentile, sur10, { duree: 0.9 });
  source(carteDemo, "cellule", cercle(point.lat, point.lon, 300));
}
// L'adresse arrive après la note : on ne l'écrit que si la fiche montre toujours ce point.
async function nommer(point) {
  const libelle = await adresseProche(point.lat, point.lon);
  point.libelle = libelle;
  if (ficheCourante === point) $("fiche-lieu").textContent = libelle;
}

async function tester(lat, lon) {
  const numero = ++numeroDemo;
  $("planche-aide").classList.add("cache");
  const el = poserPastille({ lat, lon });
  try {
    const [resultat] = (await evaluerDemo([{ lat, lon }])).points;
    const point = { ...resultat, lat, lon };
    noter(el, point.percentile);
    if (numero === numeroDemo) { montrerFiche(point); nommer(point); }
  } catch (erreur) {
    el.marqueur.remove();
    if (numero === numeroDemo) {
      $("planche-aide").classList.remove("cache");
      $("planche-aide").textContent = `La note n'a pas pu être calculée : ${erreur.message}`;
    }
  }
}

async function demonstration() {
  carteDemo = new maplibregl.Map({ container: "carte-demo", style: STYLE_FOND, center: [7.3389, 47.7489], zoom: 13.6,
    attributionControl: false, dragPan: false, scrollZoom: false, boxZoom: false, dragRotate: false, keyboard: false,
    doubleClickZoom: false, touchZoomRotate: false, touchPitch: false, pitchWithRotate: false });
  carteDemo.addControl(new maplibregl.AttributionControl({ compact: true }), "top-right");
  await new Promise((ok) => carteDemo.on("load", ok));
  ajouterCouchesDonnees(carteDemo);
  // Une seule teinte, des points plus fins et un cercle plus léger : la planche reste lisible sous les notes.
  carteDemo.setPaintProperty("concurrents", "circle-color", "#2b1519");
  carteDemo.setPaintProperty("concurrents", "circle-radius", 3.4);
  carteDemo.setPaintProperty("concurrents", "circle-opacity", 0.72);
  carteDemo.setPaintProperty("concurrents", "circle-stroke-width", 1);
  carteDemo.setPaintProperty("cellule", "fill-opacity", 0.12);
  // L'attribution reste accessible par son bouton, sans couvrir la carte au chargement.
  carteDemo.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
  carteDemo.on("click", (e) => tester(e.lngLat.lat, e.lngLat.lng));
  // Carte des notes en fond : les zones foncées sont celles où un restaurant de passage serait bien placé.
  lireJson(`/api/villes/${DEMO.code}/notes?concept=passage`).then((r) => {
    source(carteDemo, "notes", r.carreaux);
    carteDemo.setPaintProperty("notes", "fill-opacity", 0.28); // un lavis : les pastilles restent la lecture principale
    carteDemo.setLayoutProperty("notes", "visibility", "visible");
    document.querySelector(".legende-zones").hidden = false;
  }).catch(() => { /* décoratif : la planche reste lisible sans ce fond */ });
  try {
    const [ville, resultat] = await Promise.all([
      lireJson(`/api/villes/${DEMO.code}`),
      lireJson(`/api/villes/${DEMO.code}/recommandations?n=5&concept=passage&ecart=600`),
    ]);
    source(carteDemo, "concurrents", concurrentsGeojson(ville.concurrents, new Set(), ""));
    if (!resultat.sites.length) return;
    const meilleur = { ...resultat.sites[0] };
    // Sur grand écran, le meilleur coin un peu à gauche (la fiche occupe le coin droit) ;
    // sur téléphone, au-dessus du centre (la fiche occupe le bas de la carte).
    const large = matchMedia("(min-width: 900px)").matches;
    poserPastille(meilleur, 250);
    if (!numeroDemo) {
      carteDemo.jumpTo({ center: large ? [meilleur.lon + 0.008, meilleur.lat - 0.0008] : [meilleur.lon, meilleur.lat - 0.0024], zoom: large ? 14.5 : 14.2 });
      montrerFiche(meilleur);
      nommer(meilleur);
    }
    // Quatre autres endroits autour, vraiment évalués : la carte montre ce que l'on obtient en cliquant.
    const autour = [[0.0042, -0.0062], [-0.0034, 0.0056], [0.0058, 0.0072], [-0.0046, -0.0058]]
      .map(([a, b]) => ({ lat: meilleur.lat + a, lon: meilleur.lon + b }));
    evaluerDemo(autour).then((r) => r.points.forEach((p, i) => poserPastille({ ...p, ...autour[i] }, 700 + i * 220))).catch(() => {});
  } catch {
    $("planche-aide").textContent = "La carte de démonstration n'a pas pu charger ses données.";
  }
}

// « Ouvrir cette adresse » : la même chose qu'une recherche, sur le point affiché.
$("fiche-ouvrir").addEventListener("click", async () => {
  if (!ficheCourante) return;
  const bouton = $("fiche-ouvrir");
  if (bouton.disabled) return;
  const point = ficheCourante;
  bouton.disabled = true;
  try {
    const projet = await creerProjet(DEMO.code, `Recherche ${DEMO.nom}`);
    const { lat, lon, libelle } = point;
    const nom = libelle && !libelle.startsWith("Point ") ? libelle : "";
    location.href = `app.html?projet=${projet.id}&vue=carte#point=${lat},${lon},${encodeURIComponent(nom.slice(0, 200))}`;
  } catch (erreur) {
    bouton.disabled = false;
    $("fiche-detail").textContent = `La recherche n'a pas pu être créée : ${erreur.message}`;
  }
});
$("suite-lien").addEventListener("click", (e) => {
  if (e.currentTarget.getAttribute("href") !== "#carte-demo") return;
  e.preventDefault();
  $("carte-demo").scrollIntoView({ behavior: calme ? "auto" : "smooth", block: "center" });
  if (!calme) M.animate($("planche-aide"), { transform: ["scale(1)", "scale(1.08)", "scale(1)"] }, { duration: 0.5, delay: 0.3 });
});

/* ---------- Mes recherches : affichées seulement si ce navigateur en garde ---------- */

const date = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long" });

async function afficherProjets() {
  const ids = mesProjets();
  if (!ids.length) return;
  const projets = await Promise.all(ids.map((id) => lireJson(`/api/projets/${encodeURIComponent(id)}`).catch((e) => {
    if (e.statut === 404) retenirProjet(id, false);
    return null;
  })));
  const presents = projets.filter(Boolean).sort((a, b) => b.modifie.localeCompare(a.modifie));
  if (!presents.length) return;
  $("projets").hidden = false;
  $("lien-recherches").hidden = false;
  $("projets-liste").innerHTML = presents.map((p) => {
    const retenues = p.adresses.filter((a) => a.statut === "retenu").length;
    return `<li class="projet" data-id="${echapper(p.id)}">
      <a href="app.html?projet=${encodeURIComponent(p.id)}">
        <span class="projet-nom">${echapper(p.nom)}</span>
        <span class="projet-meta">${nombre.format(p.adresses.length)} adresse${p.adresses.length > 1 ? "s" : ""}${retenues ? `, ${retenues} retenue${retenues > 1 ? "s" : ""}` : ""}${p.reseau.length ? `, ${p.reseau.length} restaurant${p.reseau.length > 1 ? "s" : ""} à vous` : ""}</span>
        <span class="projet-date">Modifiée le ${date.format(new Date(p.modifie))}</span>
      </a>
      <button type="button" class="bouton-icone" data-action="supprimer" aria-label="Supprimer la recherche ${echapper(p.nom)}"><i class="ph ph-trash" aria-hidden="true"></i></button>
    </li>`;
  }).join("");
  // Raccourci dans l'ouverture : reprendre la dernière recherche plutôt que la démonstration.
  const lien = $("suite-lien");
  lien.href = `app.html?projet=${encodeURIComponent(presents[0].id)}`;
  lien.textContent = `Reprendre « ${presents[0].nom} »`;
}

$("projets-liste").addEventListener("click", async (e) => {
  const bouton = e.target.closest('[data-action="supprimer"]');
  if (!bouton) return;
  const ligne = bouton.closest(".projet");
  if (bouton.disabled) return;
  const nom = ligne.querySelector(".projet-nom").textContent;
  if (!confirm(`Supprimer définitivement « ${nom} » ? Ses adresses et ses notes seront perdues, y compris pour les personnes qui ont le lien.`)) return;
  bouton.disabled = true;
  try {
    await lireJson(`/api/projets/${encodeURIComponent(ligne.dataset.id)}`, { method: "DELETE" });
    retenirProjet(ligne.dataset.id, false);
    ligne.remove();
    const suivante = $("projets-liste").querySelector("a");
    if (suivante) {
      $("suite-lien").href = suivante.href;
      $("suite-lien").textContent = `Reprendre « ${suivante.querySelector(".projet-nom").textContent} »`;
      suivante.focus({ preventScroll: true });
    }
    if (!$("projets-liste").children.length) {
      $("projets").hidden = true;
      $("lien-recherches").hidden = true;
      $("suite-lien").href = "#carte-demo";
      $("suite-lien").textContent = "Ou cliquez sur la carte de Mulhouse";
    }
  } catch (erreur) {
    alert(`Suppression impossible : ${erreur.message}`);
  } finally { bouton.disabled = false; }
});

/* ---------- Scènes de la grille « Comment ça marche » ---------- */

const SCENES = {
  // Le curseur va de point en point ; chaque clic fait éclore une note.
  async carte(tuile) {
    const curseur = tuile.querySelector(".mini-curseur");
    for (const pin of tuile.querySelectorAll(".mini-pin")) {
      await M.animate(curseur, { left: pin.style.getPropertyValue("--x"), top: pin.style.getPropertyValue("--y") }, { duration: 0.6, ease: SORTIE }).finished;
      await M.animate(curseur, { transform: ["scale(1)", "scale(0.78)", "scale(1)"] }, { duration: 0.22 }).finished;
      pin.classList.add("pose");
      eclore(pin);
    }
    // Le curseur se range dans un coin pour ne pas cacher la dernière note.
    M.animate(curseur, { left: "90%", top: "84%" }, { duration: 0.8, ease: SORTIE });
  },
  // L'adresse se tape lettre à lettre, puis le verdict rebondit.
  recherche(tuile) {
    const frappe = tuile.querySelector(".mini-frappe"), texte = frappe.textContent;
    frappe.textContent = "";
    let n = 0;
    const lettre = setInterval(() => {
      frappe.textContent = texte.slice(0, ++n);
      if (n < texte.length) return;
      clearInterval(lettre);
      setTimeout(() => { tuile.classList.add("fini"); rebondir(tuile.querySelector(".mini-resultat"), { echelle: 0.9, y: 14 }); }, 250);
    }, 55);
  },
  locaux(tuile) {
    tuile.querySelectorAll(".mini-local").forEach((el, i) => eclore(el, 150 + i * 160));
    eclore(tuile.querySelector(".mini-bulle"), 950);
  },
  classement(tuile) { entrer(tuile.querySelectorAll(".mini-classement li"), { pas: 0.09, y: 10, delai: 0.15 }); },
};

/* ---------- Mouvement : chaque animation raconte quelque chose ---------- */

// En-tête : un filet apparaît dès que la page a défilé (observateur, pas d'écoute du défilement).
new IntersectionObserver(([e]) => $("entete").classList.toggle("defile", !e.isIntersecting)).observe($("repere-haut"));
document.querySelector(".entete-action").addEventListener("click", () => setTimeout(() => texteProjet.focus({ preventScroll: true }), calme ? 0 : 450));

entrer(".ouverture [data-entree]", { pas: 0.08, y: 16 });
revelerAuDefilement();

if (!calme) {
  // Les tuiles jouent leur scène quand on les voit.
  M.inView(".tuile[data-scene]", (x) => {
    const tuile = x.target ?? x;
    if (tuile.classList.contains("joue")) return;
    tuile.classList.add("joue");
    SCENES[tuile.dataset.scene]?.(tuile);
  }, { amount: 0.5 });
  // Le graphique se construit tranche par tranche : on lit la répartition dans l'ordre des notes.
  M.inView(".graphe", (x) => {
    const graphe = x.target ?? x;
    graphe.classList.add("joue");
    M.animate(graphe.querySelectorAll(".barre"), { transform: ["scaleY(0)", "scaleY(1)"] }, { duration: 0.7, ease: SORTIE, delay: M.stagger(0.06, { startDelay: 0.1 }) });
  }, { amount: 0.4 });
}

// Lueur au bord des tuiles (d'après « Glowing Effect », 21st.dev) : lectures d'abord, écritures ensuite.
if (!calme && matchMedia("(hover: hover)").matches) {
  let attente = false, px = 0, py = 0;
  addEventListener("pointermove", (e) => {
    px = e.clientX; py = e.clientY;
    if (attente) return;
    attente = true;
    requestAnimationFrame(() => {
      attente = false;
      const tuiles = [...document.querySelectorAll(".lueur")];
      const cadres = tuiles.map((el) => el.getBoundingClientRect());
      tuiles.forEach((el, i) => {
        const r = cadres[i];
        const ecart = Math.hypot(Math.max(r.left - px, 0, px - r.right), Math.max(r.top - py, 0, py - r.bottom));
        el.style.setProperty("--lx", `${px - r.left}px`);
        el.style.setProperty("--ly", `${py - r.top}px`);
        el.style.setProperty("--lo", Math.max(0, 1 - ecart / 80).toFixed(2));
      });
    });
  }, { passive: true });
}

demonstration();
afficherProjets();
