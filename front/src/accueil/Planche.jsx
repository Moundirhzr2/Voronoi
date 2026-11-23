import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AttributionControl, Map as CarteMapLibre } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { ArrowRight, ArrowsOut } from "@phosphor-icons/react";
import { adresseProche, creerProjet, envoyerJson, lireJson } from "../lib/api.js";
import { accord, coordonnee, sur10, verdict } from "../lib/format.js";
import { cercle, concurrentsGeojson } from "../lib/donnees.js";
import { STYLE_FOND, ajouterCouchesDonnees, reperer, source } from "../lib/carte.js";
import { eclore, RESSORT_VIF, SORTIE } from "../lib/mouvement.js";
import Cadre from "./Cadre.jsx";
import { Compteur } from "./Revele.jsx";

const DEMO = { code: "68224", nom: "Mulhouse" };
const MOTS = { 4: "Très bon emplacement", 3: "Bon emplacement", 2: "Emplacement moyen", 1: "Emplacement faible" };
const AIDE = "Cliquez pour tester un endroit";
const evaluerDemo = (points) => envoyerJson(`/api/villes/${DEMO.code}/evaluer`, "POST", { points, concept: "passage", rayon: 1000, reseau: [] });

/* La planche : Mulhouse, de vraies notes, et chaque clic en donne une nouvelle. La carte (MapLibre) reste impérative :
   une instance créée une fois ; les pastilles sont des repères DOM qui éclosent ; la fiche et l'aide sont rendues par React. */
export default function Planche() {
  const conteneur = useRef(null);
  const [fiche, setFiche] = useState(null);
  const [aide, setAide] = useState(AIDE);
  const [zones, setZones] = useState(false);
  const [prete, setPrete] = useState(false);
  const [ouverture, setOuverture] = useState(false);
  const [erreurFiche, setErreurFiche] = useState("");

  useEffect(() => {
    const carte = new CarteMapLibre({ container: conteneur.current, style: STYLE_FOND, center: [7.3389, 47.7489], zoom: 13.6,
      attributionControl: false, dragPan: false, scrollZoom: false, boxZoom: false, dragRotate: false, keyboard: false,
      doubleClickZoom: false, touchZoomRotate: false, touchPitch: false, pitchWithRotate: false });
    carte.addControl(new AttributionControl({ compact: true }), "top-right");
    // Pour les parcours de test de bout en bout : ils placent leurs clics avec carteDemo.project().
    window.carteDemo = carte;
    let actif = true, numero = 0;

    function poser(point, delai = 0) {
      const el = document.createElement("span");
      el.className = "pastille pastille-essai";
      el.setAttribute("aria-hidden", "true");
      if (point.percentile != null) noter(el, point.percentile);
      el.marqueur = reperer(carte, el, [point.lon, point.lat]);
      eclore(el, delai);
      return el;
    }
    function noter(el, percentile) {
      el.dataset.niveau = verdict(percentile).niveau;
      el.textContent = sur10(percentile);
    }
    // L'adresse arrive après la note : elle ne remplace le libellé que si la fiche montre toujours ce point.
    async function montrer(point) {
      setErreurFiche("");
      setFiche(point);
      source(carte, "cellule", cercle(point.lat, point.lon, 300));
      const libelle = await adresseProche(point.lat, point.lon);
      if (actif) setFiche((f) => (f?.cle === point.cle ? { ...f, libelle } : f));
    }
    async function tester(lat, lon) {
      const n = ++numero;
      setAide(null);
      const el = poser({ lat, lon });
      try {
        const [resultat] = (await evaluerDemo([{ lat, lon }])).points;
        if (!actif) return;
        noter(el, resultat.percentile);
        if (n === numero) montrer({ ...resultat, lat, lon, cle: `${lat},${lon}` });
      } catch (erreur) {
        el.marqueur.remove();
        if (actif && n === numero) setAide(`La note n'a pas pu être calculée : ${erreur.message}`);
      }
    }

    carte.on("load", async () => {
      if (!actif) return;
      ajouterCouchesDonnees(carte);
      setPrete(true);
      // Une seule teinte, des points plus fins et un cercle plus léger : la planche reste lisible sous les notes.
      carte.setPaintProperty("concurrents", "circle-color", "#2b1519");
      carte.setPaintProperty("concurrents", "circle-radius", 3.4);
      carte.setPaintProperty("concurrents", "circle-opacity", 0.72);
      carte.setPaintProperty("concurrents", "circle-stroke-width", 1);
      carte.setPaintProperty("cellule", "fill-opacity", 0.12);
      // L'attribution reste accessible par son bouton, sans couvrir la carte au chargement.
      carte.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      carte.on("click", (e) => tester(e.lngLat.lat, e.lngLat.lng));
      // Carte des notes en lavis : les zones foncées sont celles où un restaurant de passage serait bien placé. Décoratif.
      lireJson(`/api/villes/${DEMO.code}/notes?concept=passage`).then((r) => {
        if (!actif) return;
        source(carte, "notes", r.carreaux);
        carte.setPaintProperty("notes", "fill-opacity", 0.09);
        carte.setLayoutProperty("notes", "visibility", "visible");
        setZones(true);
      }).catch(() => {});
      try {
        const [ville, resultat] = await Promise.all([
          lireJson(`/api/villes/${DEMO.code}`),
          lireJson(`/api/villes/${DEMO.code}/recommandations?n=5&concept=passage&ecart=600`),
        ]);
        if (!actif) return;
        source(carte, "concurrents", concurrentsGeojson(ville.concurrents, new Set(), ""));
        if (!resultat.sites.length) return;
        const meilleur = { ...resultat.sites[0], cle: "meilleur" };
        poser(meilleur, 250);
        if (!numero) {
          // La fiche occupe tout le bas de la planche sur écran étroit, le coin bas droit ailleurs. La marge de caméra garde
          // le meilleur coin visible au-dessus d'elle (planche étroite ou en hauteur) ou à sa gauche (planche en largeur).
          const { clientWidth: l, clientHeight: h } = conteneur.current;
          const dessous = matchMedia("(max-width: 899px)").matches || h > l * 1.05;
          carte.jumpTo({ center: [meilleur.lon, meilleur.lat], zoom: dessous ? 14.3 : 14.5,
            padding: dessous ? { top: Math.min(170, h * 0.28), bottom: Math.min(210, h * 0.34), left: 0, right: 0 } : { top: 0, bottom: 0, left: 0, right: 340 } });
          montrer(meilleur);
        }
        // Quatre autres endroits autour, vraiment évalués : la carte montre ce que l'on obtient en cliquant.
        const autour = [[0.0042, -0.0062], [-0.0034, 0.0056], [0.0058, 0.0072], [-0.0046, -0.0058]]
          .map(([a, b]) => ({ lat: meilleur.lat + a, lon: meilleur.lon + b }));
        evaluerDemo(autour).then((r) => r.points.forEach((p, i) => poser({ ...p, ...autour[i] }, 700 + i * 220))).catch(() => {});
      } catch {
        if (actif) setAide("La carte de démonstration n'a pas pu charger ses données.");
      }
    });
    return () => { actif = false; carte.remove(); };
  }, []);

  // « Ouvrir cette adresse » : la même chose qu'une recherche, sur le point affiché.
  async function ouvrir() {
    if (!fiche || ouverture) return;
    setOuverture(true);
    try {
      const projet = await creerProjet(DEMO.code, `Recherche ${DEMO.nom}`);
      const nom = fiche.libelle && !fiche.libelle.startsWith("Point ") ? fiche.libelle : "";
      location.href = `app.html?projet=${projet.id}&vue=carte#point=${fiche.lat},${fiche.lon},${encodeURIComponent(nom.slice(0, 200))}`;
    } catch (erreur) {
      setOuverture(false);
      setErreurFiche(`La recherche n'a pas pu être créée : ${erreur.message}`);
    }
  }

  // « Agrandir la carte » : une recherche sur Mulhouse, ouverte directement en carte plein écran.
  async function agrandir() {
    if (ouverture) return;
    setOuverture(true);
    try {
      const projet = await creerProjet(DEMO.code, `Recherche ${DEMO.nom}`);
      location.href = `app.html?projet=${projet.id}&vue=carte`;
    } catch (erreur) {
      setOuverture(false);
      setAide(`La carte n'a pas pu s'ouvrir : ${erreur.message}`);
    }
  }

  const a = fiche?.activite || {};
  const coordonnees = fiche ? `${coordonnee(fiche.lat, "N", "S")} · ${coordonnee(fiche.lon, "E", "O")}` : "";
  return (
    <Cadre coordonnees={coordonnees} zones={zones} aide={aide}>
      <motion.div className="carte-demo" ref={conteneur} role="region" aria-label="Carte de Mulhouse : cliquez sur un endroit pour obtenir sa note"
        initial={{ opacity: 0 }} animate={{ opacity: prete ? 1 : 0 }} transition={{ duration: 0.5, ease: SORTIE }} />
      <button type="button" className="agrandir" onClick={agrandir} disabled={ouverture}>
        <ArrowsOut weight="bold" aria-hidden="true" />{ouverture ? "Ouverture…" : "Agrandir la carte"}
      </button>
      {/* Annonce aux lecteurs d'écran : une phrase finale, pas le chiffre qui défile. */}
      <p className="visuellement-cache" aria-live="polite">
        {fiche ? `${sur10(fiche.percentile)} sur 10, ${MOTS[verdict(fiche.percentile).niveau].toLowerCase()}. ${fiche.libelle || ""}` : ""}
      </p>
      {/* La fiche monte sur un ressort à son arrivée ; ensuite, seule la note défile d'une valeur à l'autre. */}
      <div>
        <AnimatePresence>
          {fiche && (
            <motion.div className="demo-fiche" initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ ...RESSORT_VIF, delay: fiche.cle === "meilleur" ? 0.5 : 0 }}>
              <p className="demo-lieu">{fiche.libelle || "Recherche de l'adresse…"}</p>
              <p className="demo-note">
                <strong><Compteur valeur={fiche.percentile} format={sur10} duree={0.9} /></strong>
                <span className="demo-sur">/10</span><span className="demo-mot">{MOTS[verdict(fiche.percentile).niveau]}</span>
              </p>
              <p className="demo-detail">
                {erreurFiche || `${accord(a.commerce ?? 0, "commerce")} et ${accord(a.transport ?? 0, "arrêt")} de tram ou de bus à moins de 300 m.`
                  + (fiche.dans_commune === false ? ` Hors de ${DEMO.nom} : comparé quand même à la ville.` : "")}
              </p>
              <button type="button" className="lien-action" id="fiche-ouvrir" disabled={ouverture} onClick={ouvrir}>
                Ouvrir cette adresse<ArrowRight aria-hidden="true" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Cadre>
  );
}
