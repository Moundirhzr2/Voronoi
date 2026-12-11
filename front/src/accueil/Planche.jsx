import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AttributionControl, Map as CarteMapLibre } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { ArrowRight, ArrowsOut } from "@phosphor-icons/react";
import { adresseProche, creerProjet, envoyerJson, lireJson } from "../lib/api.js";
import { accord, sur10, verdict } from "../lib/format.js";
import { cercle, concurrentsGeojson } from "../lib/donnees.js";
import { STYLE_FOND, ajouterCouchesDonnees, reperer, source } from "../lib/carte.js";
import { eclore, RESSORT_VIF, SORTIE } from "../lib/mouvement.js";
import { Compteur } from "./Revele.jsx";

const DEMO = { code: "68224", nom: "Mulhouse" };
const MOTS = { 4: "Très bon emplacement", 3: "Bon emplacement", 2: "Emplacement moyen", 1: "Emplacement faible" };
const evaluerDemo = (points) => envoyerJson(`/api/villes/${DEMO.code}/evaluer`, "POST", { points, concept: "passage", rayon: 1000, reseau: [] });
// « 6 Avenue Auguste Wicky 68100 Mulhouse » → « 6 Avenue Auguste Wicky » (la fiche), puis « Avenue Auguste Wicky » (un repère).
const adresse = (libelle) => libelle.replace(/\s+\d{5}\s.*$/, "");
const rue = (libelle) => adresse(libelle).replace(/^\d+\S*\s+/, "");

/* Le fond de l'ouverture : Mulhouse en plein écran, ses cinq meilleurs coins numérotés, et une fiche en verre en bas à droite.
   Un clic sur un repère montre sa note ; un clic ailleurs sur la carte note ce point. La carte (MapLibre) reste impérative :
   une instance créée une fois ; repères et fondu sont des éléments DOM ; la fiche est rendue par React. */
export default function Planche() {
  const conteneur = useRef(null);
  const [fiche, setFiche] = useState(null);
  const [aide, setAide] = useState("");
  const [prete, setPrete] = useState(false);
  const [ouverture, setOuverture] = useState(false);
  const [erreurFiche, setErreurFiche] = useState("");

  useEffect(() => {
    const carte = new CarteMapLibre({ container: conteneur.current, style: STYLE_FOND, center: [7.3389, 47.7489], zoom: 13.4,
      attributionControl: false, dragPan: false, scrollZoom: false, boxZoom: false, dragRotate: false, keyboard: false,
      doubleClickZoom: false, touchZoomRotate: false, touchPitch: false, pitchWithRotate: false });
    carte.addControl(new AttributionControl({ compact: true }), "top-right");
    // Le bas de la carte se fond dans la page. Placé dans le conteneur du canevas : au-dessus de la carte, sous les repères.
    const voile = document.createElement("div");
    voile.className = "carte-voile";
    carte.getCanvasContainer().append(voile);
    // Pour les parcours de test de bout en bout : ils placent leurs clics avec carteDemo.project().
    window.carteDemo = carte;
    let actif = true, numero = 0, sites = [];
    const reperes = [];

    const choisir = (cle) => reperes.forEach((r) => r.el.setAttribute("aria-pressed", String(r.cle === cle)));
    function noter(el, percentile) {
      el.dataset.niveau = verdict(percentile).niveau;
      el.textContent = sur10(percentile);
    }
    // L'adresse arrive après la note : elle ne remplace le libellé que si la fiche montre toujours ce point.
    async function montrer(point) {
      setErreurFiche("");
      setFiche(point);
      choisir(point.cle);
      source(carte, "cellule", cercle(point.lat, point.lon, 300));
      if (point.libelle) return;
      const libelle = await adresseProche(point.lat, point.lon);
      if (actif) setFiche((f) => (f?.cle === point.cle ? { ...f, libelle } : f));
    }
    async function tester(lat, lon) {
      const n = ++numero;
      const el = document.createElement("span");
      el.className = "pastille pastille-essai";
      el.setAttribute("aria-hidden", "true");
      const marqueur = reperer(carte, el, [lon, lat]);
      eclore(el);
      try {
        const [resultat] = (await evaluerDemo([{ lat, lon }])).points;
        if (!actif) return;
        noter(el, resultat.percentile);
        if (n === numero) montrer({ ...resultat, lat, lon, cle: `${lat},${lon}` });
      } catch (erreur) {
        marqueur.remove();
        if (actif && n === numero) setAide(`La note n'a pas pu être calculée : ${erreur.message}`);
      }
    }
    // Un des cinq meilleurs coins : un rond numéroté, comme un sommet sur une carte ; « rue (note) » s'affiche au survol.
    function poserCoin(site, rang) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "repere";
      el.setAttribute("aria-pressed", "false");
      const numeroEl = Object.assign(document.createElement("span"), { className: "repere-rang", textContent: rang });
      const nom = Object.assign(document.createElement("span"), { className: "repere-nom", textContent: `Coin n° ${rang} (${sur10(site.percentile)})` });
      numeroEl.setAttribute("aria-hidden", "true");
      el.append(numeroEl, nom);
      // Sans stopPropagation, la carte recevrait aussi le clic et noterait un point d'essai sous le repère.
      el.addEventListener("click", (e) => { e.stopPropagation(); montrer(site); });
      reperer(carte, el, [site.lon, site.lat]);
      reperes.push({ el, cle: site.cle });
      eclore(el, 350 + rang * 140);
      adresseProche(site.lat, site.lon).then((libelle) => {
        if (!actif) return;
        site.libelle = libelle;
        if (!libelle.startsWith("Point ")) nom.textContent = `${rue(libelle)} (${sur10(site.percentile)})`;
        setFiche((f) => (f?.cle === site.cle ? { ...f, libelle } : f));
      });
    }
    // La ville reste à l'échelle des rues ; le meilleur coin et ses voisins vont là où il n'y a pas de texte, mesuré sur la
    // page : sur grand écran, à droite de la barre et sous le titre, au-dessus de la fiche ; ailleurs, dans la bande de carte
    // que la page laisse entre la colonne et la fiche.
    function cadrer() {
      if (!sites.length || !conteneur.current) return;
      const c = conteneur.current.getBoundingClientRect();
      const page = conteneur.current.closest(".ouverture");
      const mesure = (sel) => page.querySelector(sel).getBoundingClientRect();
      const titre = mesure(".titre-verre"), action = mesure(".ouverture-action"), accroche = mesure(".accroche");
      const cible = c.width >= 1280
        ? { x: (Math.max(action.right, accroche.right) + c.right) / 2, y: (titre.bottom + c.bottom - 240) / 2 }
        : { x: c.left + c.width / 2, y: (action.bottom + c.bottom - (c.width < 900 ? 350 : 250)) / 2 };
      // Le meilleur coin et ses voisins à moins de 900 m (75 km par degré de longitude, 111 par degré de latitude, ici).
      const [premier] = sites;
      const proches = sites.filter((p) => Math.hypot((p.lon - premier.lon) * 75000, (p.lat - premier.lat) * 111000) < 900);
      const centre = [proches.reduce((s, p) => s + p.lon, 0) / proches.length, proches.reduce((s, p) => s + p.lat, 0) / proches.length];
      carte.easeTo({ center: centre, zoom: c.width >= 900 ? 14 : 13.6, duration: 0,
        offset: [cible.x - (c.left + c.width / 2), cible.y - (c.top + c.height / 2)] });
      degager();
    }
    // Un coin qui tomberait sous le texte, la fiche ou le bouton Agrandir est masqué : la page reste lisible.
    function degager() {
      const c = conteneur.current.getBoundingClientRect();
      const page = conteneur.current.closest(".ouverture");
      const obstacles = [".titre-verre", ".accroche", ".ouverture-action", ".agrandir"].map((sel) => page.querySelector(sel).getBoundingClientRect());
      // La fiche n'est peut-être pas encore là : sa place est réservée (bas droit, ou tout le bas sur téléphone).
      obstacles.push(c.width < 900 ? { left: c.left, right: c.right, top: c.bottom - 350, bottom: c.bottom }
        : { left: c.right - 440, right: c.right, top: c.bottom - 250, bottom: c.bottom });
      const marge = 10;
      for (const { el } of reperes) {
        const b = el.getBoundingClientRect();
        const cache = obstacles.some((o) => b.left < o.right + marge && o.left - marge < b.right && b.top < o.bottom + marge && o.top - marge < b.bottom)
          || b.right < c.left || b.left > c.right || b.bottom < c.top || b.top > c.bottom;
        el.classList.toggle("repere-cache", cache);
      }
    }
    carte.on("resize", cadrer);

    carte.on("load", async () => {
      if (!actif) return;
      ajouterCouchesDonnees(carte);
      setPrete(true);
      // Une seule teinte, des points fins et un cercle léger : en fond, la carte porte le titre sans lui faire concurrence.
      carte.setPaintProperty("concurrents", "circle-color", "#2b1519");
      carte.setPaintProperty("concurrents", "circle-radius", 2.8);
      carte.setPaintProperty("concurrents", "circle-opacity", 0.4);
      carte.setPaintProperty("concurrents", "circle-stroke-width", 1);
      carte.setPaintProperty("cellule", "fill-opacity", 0.12);
      // En fond, noms de rue, cartouches de route et aéroports passeraient à travers le titre : seuls les noms de lieux restent.
      for (const { id, type } of carte.getStyle().layers)
        if (type === "symbol" && /^(highway|road_shield|airport|waterway|water_name_line)/.test(id)) carte.setLayoutProperty(id, "visibility", "none");
      carte.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      carte.on("click", (e) => tester(e.lngLat.lat, e.lngLat.lng));
      // Carte des notes en lavis : les zones foncées sont celles où un restaurant de passage serait bien placé. Décoratif.
      lireJson(`/api/villes/${DEMO.code}/notes?concept=passage`).then((r) => {
        if (!actif) return;
        source(carte, "notes", r.carreaux);
        carte.setPaintProperty("notes", "fill-opacity", 0.14);
        carte.setLayoutProperty("notes", "visibility", "visible");
      }).catch(() => {});
      // Le diagramme de Voronoï des établissements, en traits fins : chaque zone a son restaurant le plus proche.
      lireJson(`/api/villes/${DEMO.code}/voronoi`).then((r) => {
        if (!actif) return;
        carte.addSource("voronoi", { type: "geojson", data: r.aretes });
        carte.addLayer({ id: "voronoi", type: "line", source: "voronoi",
          paint: { "line-color": "#1a1a1a", "line-width": 1, "line-opacity": 0.32 } }, "concurrents");
      }).catch(() => {});
      try {
        const [ville, resultat] = await Promise.all([
          lireJson(`/api/villes/${DEMO.code}`),
          lireJson(`/api/villes/${DEMO.code}/recommandations?n=5&concept=passage&ecart=600`),
        ]);
        if (!actif) return;
        source(carte, "concurrents", concurrentsGeojson(ville.concurrents, new Set(), ""));
        sites = resultat.sites.slice(0, 5).map((s, i) => ({ ...s, cle: `coin-${i + 1}` }));
        if (!sites.length) return;
        sites.forEach((s, i) => poserCoin(s, i + 1));
        cadrer();
        if (!numero) montrer(sites[0]);
      } catch {
        if (actif) setAide("La carte de démonstration n'a pas pu charger ses données.");
      }
    });
    return () => { actif = false; carte.remove(); };
  }, []);

  // Créer une recherche sur Mulhouse puis ouvrir la carte de travail, sur le point affiché (« Ouvrir cette adresse ») ou en entier.
  async function ouvrir(surPoint) {
    if (ouverture) return;
    setOuverture(true);
    try {
      const projet = await creerProjet(DEMO.code, `Recherche ${DEMO.nom}`);
      const nom = fiche?.libelle && !fiche.libelle.startsWith("Point ") ? fiche.libelle : "";
      location.href = `app.html?projet=${projet.id}&vue=carte` + (surPoint && fiche ? `#point=${fiche.lat},${fiche.lon},${encodeURIComponent(nom.slice(0, 200))}` : "");
    } catch (erreur) {
      setOuverture(false);
      (surPoint ? setErreurFiche : setAide)(`La recherche n'a pas pu être créée : ${erreur.message}`);
    }
  }

  const a = fiche?.activite || {};
  const niveau = fiche ? verdict(fiche.percentile).niveau : 0;
  return (
    <div className="ouverture-carte">
      <motion.div className="carte-demo" ref={conteneur} role="region" aria-label="Carte de Mulhouse : cliquez sur un endroit pour obtenir sa note"
        initial={{ opacity: 0 }} animate={{ opacity: prete ? 1 : 0 }} transition={{ duration: 0.8, ease: SORTIE }} />
      <button type="button" className="agrandir" onClick={() => ouvrir(false)} disabled={ouverture}>
        <ArrowsOut weight="bold" aria-hidden="true" />{ouverture ? "Ouverture…" : "Agrandir la carte"}
      </button>
      {/* Annonce aux lecteurs d'écran : une phrase finale, pas le chiffre qui défile. */}
      <p className="visuellement-cache" aria-live="polite">
        {fiche ? `${sur10(fiche.percentile)} sur 10, ${MOTS[niveau].toLowerCase()}. ${fiche.libelle || ""}` : aide}
      </p>
      <AnimatePresence>
        {(fiche || aide) && (
          <motion.div className="demo-fiche" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ ...RESSORT_VIF, delay: 0.6 }}>
            {fiche && (
              <>
                <div className="fiche-haut">
                  <p className="demo-lieu">{fiche.libelle ? adresse(fiche.libelle) : "Recherche de l'adresse…"}</p>
                  <p className="demo-note" data-niveau={niveau}>
                    <strong><Compteur valeur={fiche.percentile} format={sur10} duree={0.9} /></strong><span>/10</span>
                  </p>
                </div>
              </>
            )}
            <div className="fiche-bas">
              <p className="demo-detail">
                {fiche ? (erreurFiche || (
                  <>
                    <b>{MOTS[niveau]}</b> · {accord(a.commerce ?? 0, "commerce")}, {accord(a.transport ?? 0, "arrêt")} à 300 m
                    {fiche.dans_commune === false ? ` · hors de ${DEMO.nom}` : ""}
                  </>
                )) : aide}
              </p>
              {fiche && (
                <button type="button" className="fiche-bouton" id="fiche-ouvrir" aria-label="Ouvrir cette adresse sur la carte de travail" disabled={ouverture}
                  onClick={() => ouvrir(true)}>
                  Ouvrir<ArrowRight weight="bold" aria-hidden="true" />
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
