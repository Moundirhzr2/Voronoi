// Régressions sans navigateur : réponses différées, horloges et carte simulées.
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const differee = () => {
  let resolve, reject;
  const promise = new Promise((ok, non) => { resolve = ok; reject = non; });
  return { promise, resolve, reject };
};
const finir = () => new Promise(setImmediate);

function page(fichier = "app.js") {
  const elements = new Map(), minuteries = new Map(), medias = new Map(), stockage = new Map();
  let numero = 0;
  const document = { activeElement: null };
  class Element {
    constructor() {
      this.hidden = true; this.value = "1000"; this.textContent = ""; this.innerHTML = "";
      this.dataset = {}; this.children = []; this.style = { setProperty() {} }; this.evenements = {};
      this.attributs = new Map(); this.descendants = new Map();
      const classes = new Set();
      this.classList = { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
        toggle: (c, actif = !classes.has(c)) => actif ? classes.add(c) : classes.delete(c) };
    }
    addEventListener(nom, rappel) { (this.evenements[nom] ??= []).push(rappel); }
    emettre(nom, evenement = {}) { return this.evenements[nom]?.[0]({ target: this, preventDefault() {}, ...evenement }); }
    setAttribute(nom, valeur) { this.attributs.set(nom, String(valeur)); }
    getAttribute(nom) { return this.attributs.get(nom) ?? null; }
    removeAttribute(nom) { this.attributs.delete(nom); }
    querySelector(s) { if (!this.descendants.has(s)) this.descendants.set(s, new Element()); return this.descendants.get(s); }
    querySelectorAll() { return []; }
    closest() { return null; }
    matches() { return false; }
    contains(el) { return el === this; }
    focus() { document.activeElement = this; }
    setSelectionRange(debut, fin) { this.selectionStart = debut; this.selectionEnd = fin; }
    blur() { this.emettre("blur"); }
    append() {}
    insertAdjacentText(position, texte) { this.textContent += texte; }
    replaceChildren(...contenu) { this.children = contenu; }
    scrollIntoView() {}
    scrollTo() {}
    getBoundingClientRect() { return { width: 100, height: 100 }; }
  }
  const element = (id) => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  Object.assign(document, {
    getElementById: element, querySelector: element,
    querySelectorAll: (s) => s.startsWith(".panneau input") ? ["nom-projet", "partager", ...(s.includes("#recherche-texte") ? ["recherche-texte"] : [])].map(element) : [],
    createElement: () => new Element(), addEventListener() {}, documentElement: new Element(),
  });
  class Carte {
    constructor() { this.evenements = {}; this.sources = new Map(); this.conteneur = new Element(); }
    on(nom, rappel) { this.evenements[nom] = rappel; return this; }
    addControl() {}
    getSource(id) {
      if (!this.sources.has(id)) this.sources.set(id, { setData(donnees) { this.donnees = donnees; } });
      return this.sources.get(id);
    }
    getLayer() { return {}; }
    getContainer() { return this.conteneur; }
    getZoom() { return 12; }
    setLayoutProperty() {}
    setPaintProperty() {}
    getPaintProperty() { return 1; }
    isMoving() { return false; }
    easeTo() {}
    jumpTo() {}
    fitBounds() {}
  }
  class Bulle {
    constructor() { this.evenements = {}; this.ouverte = false; }
    on(nom, rappel) { this.evenements[nom] = rappel; }
    isOpen() { return this.ouverte; }
    addTo() { this.ouverte = true; return this; }
    remove() { if (this.ouverte) { this.ouverte = false; this.evenements.close?.(); } }
    setLngLat() { return this; }
    setHTML(contenu) { this.contenu = contenu; return this; }
    setDOMContent(contenu) { this.contenu = contenu; return this; }
    getElement() { return null; }
  }
  class Marqueur {
    constructor({ element }) { this.element = element; }
    setLngLat() { return this; }
    addTo() { this.retire = false; return this; }
    remove() { this.retire = true; }
  }
  const contexte = vm.createContext({
    document, Element, URLSearchParams, Intl, crypto: { randomUUID: () => `id-${++numero}` },
    window: {}, location: { search: "", hash: "", pathname: "/app.html" }, history: { replaceState() {} },
    maplibregl: { Map: Carte, Popup: Bulle, Marker: Marqueur, NavigationControl: class {}, AttributionControl: class {} },
    matchMedia: (requete) => {
      if (!medias.has(requete)) medias.set(requete, { matches: requete.includes("reduced-motion"), addEventListener() {} });
      return medias.get(requete);
    },
    ResizeObserver: class { observe() {} }, IntersectionObserver: class { observe() {} },
    localStorage: { getItem: (cle) => stockage.get(cle) ?? null, setItem: (cle, valeur) => stockage.set(cle, valeur) },
    addEventListener() {}, requestAnimationFrame: (rappel) => rappel(), performance: { now: () => 0 },
    setTimeout: (rappel, delai) => { const id = ++numero; minuteries.set(id, { rappel, delai }); return id; },
    clearTimeout: (id) => minuteries.delete(id), CSS: { escape: (s) => s },
  });
  const executer = (code) => vm.runInContext(code, contexte);
  for (const nom of ["fond.js", "mouvement.js", fichier]) {
    const code = readFileSync(join(__dirname, "web", nom), "utf8").replace(/^(ouvrirProjet|demonstration|afficherProjets)\(\);$/gm, "");
    vm.runInContext(code, contexte, { filename: nom });
  }
  if (fichier === "app.js") executer(`
    etat.projet = { id: "projet", ville: "68224", nom: "Test", concept: "passage", cuisine: "", rayon: 1000, ecart: 800, n: 5, reseau: [], adresses: [] };
    etat.ville = { nom: "Mulhouse", concurrents: [], epiceries: [], locaux: [], carreaux: { features: [] } };
  `);
  return { executer, contexte, element, medias, stockage, minuteries,
    envoyer(rappel) {
      contexte.fetch = async (url, options) => {
        const resultat = rappel(url, options.method, JSON.parse(options.body));
        return { status: 200, ok: true, json: () => resultat };
      };
    },
    minuterie(delai) {
      const entree = [...minuteries].find(([, t]) => t.delai === delai);
      assert.ok(entree, `Minuterie ${delai} ms attendue`);
      minuteries.delete(entree[0]);
      return entree[1].rappel();
    },
  };
}

test("les deux pages chargent leurs scripts classiques sans collision de noms", () => {
  page(); page("accueil.js");
});

test("un lot de plus de 50 points conserve les paramètres du début", async () => {
  const p = page(), attente = differee(), demandes = [];
  p.envoyer(async (url, methode, donnees) => {
    demandes.push(JSON.parse(JSON.stringify(donnees)));
    return demandes.length === 1 ? attente.promise : { points: [] };
  });
  const calcul = p.executer("evaluer(Array.from({ length: 51 }, () => ({ lat: 48, lon: 7 })))");
  p.executer('etat.projet.concept = "quartier"; etat.projet.rayon = 2000;');
  attente.resolve({ points: [] }); await calcul;
  assert.equal(demandes.length, 2);
  assert.equal(demandes[1].concept, "passage"); assert.equal(demandes[1].rayon, 1000);
});

test("une réponse de sauvegarde ancienne ne valide pas une modification plus récente", async () => {
  const p = page(), attente = differee();
  p.envoyer(() => attente.promise);
  p.executer("enregistrer()"); p.minuterie(600); await finir();
  p.executer('etat.projet.nom = "Nouveau"; enregistrer();');
  attente.resolve({ modifie: "date" }); await finir();
  assert.equal(p.executer("nonEnregistre"), true);
  assert.equal(p.element("sauvegarde").textContent, "Modifications…");
  p.envoyer(async () => ({ modifie: "nouvelle date" }));
  p.minuterie(600); await finir();
  assert.equal(p.executer("nonEnregistre"), false);
});

test("un échec de sauvegarde ancien ne remplace pas le statut récent", async () => {
  const p = page(), attente = differee();
  p.envoyer(() => attente.promise);
  p.executer("enregistrer()"); p.minuterie(600); await finir();
  p.executer("enregistrer()"); attente.reject(new Error("ancienne erreur")); await finir();
  assert.equal(p.element("sauvegarde").textContent, "Modifications…");
  assert.equal(p.executer("nonEnregistre"), true);
});

test("l'écart ne supprime pas le recalcul général déjà programmé", () => {
  const p = page();
  p.executer("reanalyser(); apresReglage(true);");
  assert.equal([...p.minuteries.values()].filter((t) => t.delai === 300).length, 2);
});

test("les suggestions anciennes sont invalidées dès le réglage, avant le délai", async () => {
  for (const reglage of ["reanalyser()", "apresReglage(true)"]) {
    const p = page(), attente = differee();
    p.contexte.lireJson = () => attente.promise;
    const calcul = p.executer("suggerer()");
    p.executer(reglage); attente.resolve({ sites: [] }); await calcul;
    assert.equal(p.executer("etat.suggestions"), null);
  }
});

test("relancer les suggestions enlève la sélection et les anciens repères", async () => {
  const p = page();
  p.executer('etat.suggestions = { sites: [{ lat: 48, lon: 7 }] }; dessinerMarqueursSuggestions(); etat.selection = { genre: "suggestion", cle: 0 };');
  const marqueur = p.executer("marqueursSuggestions[0]");
  p.contexte.lireJson = async () => { throw new Error("erreur"); };
  await p.executer("suggerer()");
  assert.equal(marqueur.retire, true); assert.equal(p.executer("etat.selection"), null);
  assert.equal(p.executer("marqueursSuggestions.length"), 0);
});

test("un résultat récent d'adresses survit à un ancien calcul et à ses suppressions", async () => {
  const p = page(), ancienne = differee(), recente = differee();
  p.executer('etat.projet.adresses = [{ id: "a", lat: 48, lon: 7, libelle: "A", statut: "a_etudier", note: "" }];');
  p.contexte.evaluer = () => ancienne.promise;
  const premier = p.executer("evaluerAdresses()");
  p.contexte.evaluer = () => recente.promise;
  const second = p.executer("evaluerAdresses()");
  recente.resolve([{ percentile: 90, concurrents_touches: [] }]); await second;
  ancienne.resolve([{ percentile: 10, concurrents_touches: [] }]); await premier;
  assert.equal(p.executer('etat.evaluations.get("a").percentile'), 90);
  const troisieme = differee(); p.contexte.evaluer = () => troisieme.promise;
  const calcul = p.executer("evaluerAdresses()");
  p.executer('supprimerAdresse("a")');
  troisieme.resolve([{ percentile: 30 }]); await calcul;
  assert.equal(p.executer('etat.evaluations.has("a")'), false);
});

test("une ancienne erreur de point ne remplace pas sa nouvelle note", async () => {
  const p = page(), ancienne = differee();
  p.contexte.evaluer = () => ancienne.promise;
  const premier = p.executer('inspecter(48, 7, "Adresse")');
  p.contexte.evaluer = async () => [{ percentile: 90, concurrents_touches: [] }];
  await p.executer("evaluerEssais()");
  ancienne.reject(new Error("ancienne erreur")); await premier;
  assert.equal(p.executer("essais[0].percentile"), 90);
  assert.equal(p.executer("essais[0].erreur"), null);
});

test("les points en échec sortent du chargement et gardent leur erreur à la réouverture", async () => {
  const p = page();
  p.contexte.evaluer = async () => { throw new Error('<échec>'); };
  await p.executer('inspecter(48, 7, "Adresse")');
  assert.equal(p.executer("essais[0].marqueur.pastille.dataset.niveau"), "");
  p.executer("ouvrirEssai(essais[0])");
  assert.match(p.executer("bulle.contenu"), /&lt;échec&gt;/);
});

test("un recalcul en échec termine aussi le chargement d'un point encore sans note", async () => {
  const p = page(), ancienne = differee();
  p.contexte.evaluer = () => ancienne.promise;
  const initial = p.executer('inspecter(48, 7, "Adresse")');
  p.executer("etat.version++");
  p.contexte.evaluer = async () => { throw new Error("échec récent"); };
  await p.executer("evaluerEssais()");
  ancienne.resolve([{ percentile: 10 }]); await initial;
  assert.equal(p.executer("essais[0].erreur"), "échec récent");
});

test("le nom d'un point arrive même si son premier calcul est périmé", async () => {
  const p = page(), calcul = differee(), nom = differee();
  p.contexte.evaluer = () => calcul.promise; p.contexte.adresseProche = () => nom.promise;
  const initial = p.executer("inspecter(48, 7)");
  p.executer("etat.version++"); calcul.resolve([{ percentile: 10 }]); await initial;
  nom.resolve("Adresse trouvée"); await finir();
  assert.equal(p.executer("essais[0].libelle"), "Adresse trouvée");
});

test("la limite de 200 adresses conserve le point testé et sa sélection", () => {
  const p = page();
  p.executer('etat.projet.adresses = Array(200).fill({}); etat.apercu = { lat: 48, lon: 7 }; garderApercu();');
  assert.ok(p.executer("etat.apercu"));
});

test("une adresse gardée avant la réponse du géocodeur reçoit son libellé", async () => {
  const p = page(), nom = differee();
  p.contexte.adresseProche = () => nom.promise;
  p.contexte.evaluer = async () => [{ percentile: 80, concurrents_touches: [] }];
  await p.executer("inspecter(48, 7)"); p.executer("garderApercu()");
  nom.resolve("Adresse trouvée"); await finir();
  assert.equal(p.executer("etat.projet.adresses[0].libelle"), "Adresse trouvée");
  assert.equal(p.executer("essais.length"), 0);
});

test("la sauvegarde d'un point périmé redemande sa note", () => {
  const p = page(); let recalculs = 0;
  p.contexte.evaluerAdresses = () => recalculs++;
  p.executer('garder({ lat: 48, lon: 7, libelle: "Adresse" }, { percentile: 20, version: -1 });');
  assert.equal(recalculs, 1); assert.equal(p.executer("etat.evaluations.size"), 0);
});

test("le passage au téléphone conserve le point et affiche la fiche dans le panneau", async () => {
  const p = page();
  p.contexte.evaluer = async () => [{ percentile: 80, concurrents_touches: [] }];
  await p.executer('inspecter(48, 7, "Adresse")');
  p.medias.get("(max-width: 899px)").matches = true;
  p.executer("ouvrirEssai(essais[0])");
  assert.equal(p.executer("etat.selection.genre"), "point");
  assert.ok(p.executer("etat.apercu")); assert.equal(p.element("resultat-mobile").hidden, false);
  p.executer("ajouterAuReseau(essais[0])");
  assert.equal(p.executer("etat.selection"), null); assert.equal(p.executer("etat.apercu"), null);
});

test("les dates libres OSM invalides ne bloquent pas les locaux", () => {
  const p = page();
  assert.equal(p.executer('quand("inconnue")'), "");
  assert.match(p.executer('histoireLocal({ ancien: "restaurant", depuis: "inconnue" })'), /OpenStreetMap/);
});

test("la liste d'adresses conserve le champ actif et la sélection de texte", () => {
  const p = page(), ancien = p.element("ancien"), fiche = p.element("ancienne fiche");
  fiche.dataset.id = "a"; ancien.dataset.champ = "note"; ancien.selectionStart = 2; ancien.selectionEnd = 4;
  ancien.closest = () => fiche; p.contexte.document.activeElement = ancien;
  p.executer('etat.projet.adresses = [{ id: "a", libelle: "Adresse", statut: "a_etudier", note: "Texte", lat: 48, lon: 7 }]; afficherAdresses();');
  const nouveau = p.contexte.document.activeElement;
  assert.notEqual(nouveau, ancien); assert.equal(nouveau.selectionStart, 2); assert.equal(nouveau.selectionEnd, 4);
});

test("une suggestion refusée à la limite rend son bouton disponible", async () => {
  const p = page(), bouton = p.element("bouton garder"), fiche = p.element("fiche suggestion");
  fiche.dataset.i = "0";
  const cible = { closest: (s) => s === ".fiche" ? fiche : s.includes("garder") ? bouton : null };
  p.executer('etat.projet.adresses = Array(200).fill({}); etat.suggestions = { sites: [{ lat: 48, lon: 7 }] };');
  p.contexte.adresseProche = async () => "Adresse";
  await p.element("suggestions").emettre("click", { target: cible });
  assert.equal(bouton.disabled, false);
});

test("le cache d'animation ne garde que les fiches présentes", () => {
  const p = page(), liste = p.element("liste animée"), fiche = p.element("fiche animée");
  fiche.dataset.id = "a"; fiche.textContent = "Ancien"; liste.children = [fiche];
  p.contexte.listeAnimee = liste; p.executer("animerNouveaux(listeAnimee)");
  fiche.textContent = "Nouveau"; p.executer("animerNouveaux(listeAnimee)");
  assert.equal(liste._vus.size, 1); assert.equal(liste._vus.has("a|Nouveau"), true);
});

test("avant le chargement de la ville, aucune évaluation de point ne part", async () => {
  const p = page(); let calculs = 0;
  p.executer("etat.ville = null;"); p.contexte.evaluer = () => calculs++;
  await p.executer("inspecter(48, 7)");
  assert.equal(calculs, 0); assert.equal(p.executer("essais.length"), 0);
});

test("un chargement de ville échoué enlève les squelettes et ignore le cadrage tardif", async () => {
  const p = page(), chargement = differee(), centre = differee(); let cadrages = 0;
  p.executer("etat.ville = null;"); p.contexte.cadrer = () => cadrages++; p.executer("carte.jumpTo = cadrer;");
  p.contexte.lireJson = (url) => url.includes("geo.api.gouv.fr") ? centre.promise : url.endsWith("/chargement") ? Promise.resolve({ etapes: [] }) : chargement.promise;
  const ouverture = p.executer("chargerVille()"); p.minuterie(1500);
  chargement.reject(new Error("indisponible")); await ouverture;
  centre.resolve({ centre: { coordinates: [7, 48] } }); await finir();
  assert.equal(cadrages, 0); assert.equal(p.element("suggestions").innerHTML, "");
  assert.equal(p.executer("chargementEnCours"), false);
  assert.equal(p.element("recherche-texte").disabled, true);
});

test("une ville sans carreau affiche un maximum nul", async () => {
  const p = page();
  p.contexte.lireJson = async () => ({ nom: "Vide", residents_commune: 0, concurrents: [],
    carreaux: { features: [] }, types: { amenities: {}, cuisines: {} }, emprise: [47, 7, 48, 8] });
  await p.executer("chargerVille()");
  assert.equal(p.element("legende-max").textContent, "0");
});

test("les anciennes recherches d'adresse ne modifient ni les choix ni la liste fermée", async () => {
  for (const fichier of ["app.js", "accueil.js"]) {
    const p = page(fichier), anciennes = differee(), recentes = differee();
    const champ = p.element(fichier === "app.js" ? "recherche-texte" : "lanceur-texte");
    const liste = p.element(fichier === "app.js" ? "recherche-liste" : "lanceur-liste");
    const delai = fichier === "app.js" ? 220 : 200;
    p.contexte[fichier === "app.js" ? "chercherAdresses" : "chercher"] = () => anciennes.promise;
    champ.value = "ancien"; champ.emettre("input"); const premier = p.minuterie(delai);
    p.contexte[fichier === "app.js" ? "chercherAdresses" : "chercher"] = () => recentes.promise;
    champ.value = "récent"; champ.emettre("input"); const second = p.minuterie(delai);
    recentes.resolve([{ libelle: "Récent" }]); await second;
    anciennes.resolve([{ libelle: "Ancien" }]); await premier;
    assert.equal(p.executer(fichier === "app.js" ? "propositions[0].libelle" : "adresses.propositions[0].libelle"), "Récent");
    const tardive = differee(); p.contexte[fichier === "app.js" ? "chercherAdresses" : "chercher"] = () => tardive.promise;
    champ.value = "fermer"; champ.emettre("input"); const dernier = p.minuterie(delai);
    champ.emettre("keydown", { key: "Escape" }); // La liste est déjà fermée pendant la recherche.
    champ.emettre("blur"); tardive.resolve([{ libelle: "Trop tard" }]); await dernier;
    assert.equal(liste.hidden, true);
  }
});

test("une ancienne erreur d'autocomplétion ne ferme pas les nouveaux résultats", async () => {
  for (const fichier of ["app.js", "accueil.js"]) {
    const p = page(fichier), ancienne = differee();
    const champ = p.element(fichier === "app.js" ? "recherche-texte" : "lanceur-texte");
    const liste = p.element(fichier === "app.js" ? "recherche-liste" : "lanceur-liste");
    const nom = fichier === "app.js" ? "chercherAdresses" : "chercher", delai = fichier === "app.js" ? 220 : 200;
    p.contexte[nom] = () => ancienne.promise;
    champ.value = "ancien"; champ.emettre("input"); const premier = p.minuterie(delai);
    p.contexte[nom] = async () => [{ libelle: "Nouveau" }];
    champ.value = "nouveau"; champ.emettre("input"); await p.minuterie(delai);
    ancienne.reject(new Error("ancienne erreur")); await premier;
    assert.equal(liste.hidden, false);
    assert.equal(p.executer(fichier === "app.js" ? "propositions[0].libelle" : "adresses.propositions[0].libelle"), "Nouveau");
  }
});

test("Échap annule aussi une autocomplétion qui n'a pas encore répondu", async () => {
  for (const fichier of ["app.js", "accueil.js"]) {
    const p = page(fichier), attente = differee(), app = fichier === "app.js";
    const champ = p.element(app ? "recherche-texte" : "lanceur-texte");
    p.contexte[app ? "chercherAdresses" : "chercher"] = () => attente.promise;
    champ.value = "adresse"; champ.emettre("input"); const recherche = p.minuterie(app ? 220 : 200);
    champ.emettre("keydown", { key: "Escape" }); attente.resolve([{ libelle: "Tardif" }]); await recherche;
    assert.equal(p.element(app ? "recherche-liste" : "lanceur-liste").hidden, true);
  }
});

test("la carte des notes invalide les réponses dès le réglage et termine le chargement sur cache", async () => {
  const p = page(), ancienne = differee();
  p.contexte.lireJson = () => ancienne.promise;
  p.executer('fond = "notes";');
  const calcul = p.executer("chargerNotes()");
  p.executer('reanalyser();'); ancienne.resolve({ carreaux: { ancien: true } }); await calcul;
  assert.equal(p.executer('carte.getSource("notes").donnees.ancien'), undefined);
  p.executer('notesEnCache.set(`notes:${etat.projet.ville}?${parametresNotes()}`, { cache: true }); $("legende-notes").classList.add("en-cours");');
  await p.executer("chargerNotes()");
  assert.equal(p.element("legende-notes").classList.contains("en-cours"), false);
  assert.equal(p.executer('carte.getSource("notes").donnees.cache'), true);
});

test("la recherche d'accueil soumise n'ouvre pas l'ancienne saisie", async () => {
  const p = page("accueil.js"), attente = differee(); let ouvertures = 0;
  p.contexte.chercher = () => attente.promise; p.contexte.lancer = () => ouvertures++;
  p.element("lanceur-texte").value = "ancien";
  const recherche = p.element("lanceur").emettre("submit");
  p.element("lanceur-texte").value = "nouveau"; p.element("lanceur-texte").emettre("input");
  attente.resolve([{ libelle: "Ancien" }]); await recherche;
  assert.equal(ouvertures, 0);
});

test("la création d'un projet d'accueil ne part qu'une fois", async () => {
  const p = page("accueil.js"), attente = differee(); let creations = 0;
  p.contexte.creerProjet = () => { creations++; return attente.promise; };
  const choix = '{ commune: "68224", nomVille: "Mulhouse", ville: true, libelle: "Mulhouse" }';
  const premier = p.executer(`lancer(${choix})`);
  await p.executer(`lancer(${choix})`); assert.equal(creations, 1);
  attente.reject(new Error("échec")); await premier;
  assert.equal(p.element("lanceur-bouton").disabled, false); assert.equal(p.element("lanceur-texte").disabled, false);
});

test("la démonstration affiche le dernier clic même quand les réponses arrivent à l'envers", async () => {
  const p = page("accueil.js"), ancienne = differee(), recente = differee(), affiches = [];
  p.executer("carteDemo = new maplibregl.Map();");
  p.contexte.montrerFiche = (point) => affiches.push(point.lat); p.contexte.nommer = () => {};
  p.envoyer(() => ancienne.promise);
  const premier = p.executer("tester(48, 7)");
  p.envoyer(() => recente.promise);
  const second = p.executer("tester(49, 7)");
  recente.resolve({ points: [{ percentile: 90 }] }); await second;
  ancienne.resolve({ points: [{ percentile: 10 }] }); await premier;
  assert.deepEqual(affiches, [49]);
});

test("ouvrir la démonstration garde l'adresse du clic sur le bouton", async () => {
  const p = page("accueil.js"), attente = differee();
  p.executer('ficheCourante = { lat: 48, lon: 7, libelle: "Première" };');
  p.contexte.creerProjet = () => attente.promise;
  const ouverture = p.element("fiche-ouvrir").emettre("click");
  p.executer('ficheCourante = { lat: 49, lon: 8, libelle: "Deuxième" };');
  attente.resolve({ id: "projet" }); await ouverture;
  assert.match(p.contexte.location.href, /#point=48,7,/);
});

test("le projet décrit à l'accueil crée une recherche avec l'activité et la ville de la phrase", async () => {
  const p = page("accueil.js"), creations = [];
  let lecture = { activite: null, alternatives: [{ cle: "boulangerie", libelle: "Boulangerie" }] };
  p.envoyer(async () => lecture);
  p.contexte.chercher = async () => [{ libelle: "Mulhouse (68)", ville: true, commune: "68224", nomVille: "Mulhouse" }];
  p.contexte.creerProjet = async (...args) => { creations.push(args); return { id: "nouveau" }; };
  p.element("ville-texte").value = "";
  p.element("projet-texte").value = "Un truc à Mulhouse";
  await p.element("projet-form").emettre("submit");
  assert.equal(creations.length, 0); assert.equal(p.element("projet-bouton").disabled, false);
  lecture = { activite: "boulangerie", libelle: "Boulangerie", cuisine: [], clientele: ["familles"], gamme: "", lieu: "quartier", ville: "Mulhouse" };
  p.element("projet-texte").value = "Une boulangerie à Mulhouse";
  await p.element("projet-form").emettre("submit");
  assert.deepEqual(creations[0].slice(0, 2), ["68224", "Boulangerie à Mulhouse"]);
  assert.equal(creations[0][2].activite, "boulangerie"); assert.equal(creations[0][2].lieu, "quartier");
  assert.match(p.contexte.location.href, /projet=nouveau/);
});

test("en mode projet, l'évaluation passe par le moteur d'opportunité", async () => {
  const p = page(), appels = [];
  p.executer('etat.projet.activite = "boulangerie"; etat.projet.clientele = ["familles"];');
  p.envoyer((url, methode, corps) => { appels.push({ url, corps }); return Promise.resolve({ points: [{ lat: 1, lon: 2, note: 87, plus_proche: 420 }] }); });
  const [point] = await p.executer("evaluer([{ lat: 1, lon: 2 }])");
  assert.equal(appels[0].url, "/api/villes/68224/opportunites/evaluer");
  assert.equal(appels[0].corps.activite, "boulangerie"); assert.deepEqual([...appels[0].corps.clientele], ["familles"]);
  assert.equal(point.percentile, 87); assert.equal(point.rayon_vide, 420);
});

test("un stockage local mal formé ne fait pas échouer la création", () => {
  const p = page();
  for (const valeur of ['{}', '42', '"abc"', '[null, 12, "valide"]']) {
    p.stockage.set("terroir.projets", valeur);
    assert.doesNotThrow(() => p.executer('retenirProjet("nouveau")'));
    assert.equal(JSON.parse(p.stockage.get("terroir.projets"))[0], "nouveau");
  }
});

test("un succès HTTP au JSON invalide reste un échec ; les erreurs API gardent leur message", async () => {
  const p = page();
  p.contexte.fetch = async () => ({ status: 200, ok: true, json: async () => { throw new SyntaxError("JSON invalide"); } });
  await assert.rejects(p.executer('lireJson("/api")'), /JSON invalide/);
  p.contexte.fetch = async () => ({ status: 400, ok: false, json: async () => ({ erreur: "Adresse invalide" }) });
  await assert.rejects(p.executer('lireJson("/api")'), (erreur) => erreur.message === "Adresse invalide" && erreur.statut === 400);
});

test("un nouveau comptage arrête l'animation précédente du même chiffre", () => {
  const animations = [];
  const contexte = vm.createContext({ window: { Motion: { animate: () => { const a = { stop() { this.arrete = true; } }; animations.push(a); return a; } } },
    matchMedia: () => ({ matches: false }), document: { documentElement: { classList: { add() {} } } } });
  vm.runInContext(readFileSync(join(__dirname, "web/mouvement.js"), "utf8"), contexte);
  vm.runInContext('const chiffre = {}; compter(chiffre, 90, String); compter(chiffre, 10, String);', contexte);
  assert.equal(animations[0].arrete, true); assert.equal(animations.length, 2);
});
