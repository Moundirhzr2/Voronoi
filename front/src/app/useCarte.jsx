import { useEffect, useRef, useState } from "react";
import { Map as CarteMapLibre, NavigationControl, Popup } from "maplibre-gl";
import { createPortal } from "react-dom";
import { BookmarkSimple } from "@phosphor-icons/react";
import { ajouterCouchesDonnees, COULEURS_LIEUX, reperer, source, STYLE_FOND } from "../lib/carte.js";
import { cercle, concurrentsGeojson, vide } from "../lib/donnees.js";
import { eclore, calme } from "../lib/mouvement.js";
import { LIBELLES_TYPES, metres, nomCuisine, nombre, sur10, verdict } from "../lib/format.js";
import { distanceM, modeProjet, zoneConcurrence } from "./logique.js";
import { comparables, evaluationSelection, lieuDe, voisinsDe } from "./selecteurs.js";

const points = (liste, proprietes) => ({ type: "FeatureCollection", features: (liste || []).map((x, i) => ({ type: "Feature", geometry: { type: "Point", coordinates: [x.lon, x.lat] }, properties: proprietes(x, i) })) });
const ATTENUES = [["concurrents", "circle-opacity"], ["concurrents", "circle-stroke-opacity"], ["epiceries", "circle-opacity"], ["epiceries", "circle-stroke-opacity"], ["locaux", "icon-opacity"]];

// MapLibre garde ses objets et ses événements ; React garde les données et tout le contenu des bulles.
export default function useCarte(travail, conteneur) {
  const actuel = useRef(travail); actuel.current = travail;
  const objets = useRef(null), marqueurs = useRef(new Map()), [portails, setPortails] = useState(null), [survol, setSurvol] = useState(null), [telephone, setTelephone] = useState(() => matchMedia("(max-width: 899px)").matches);
  useEffect(() => {
    travail.maj({ cartePrete: false });
    const media = matchMedia("(max-width: 899px)"), mobile = () => media.matches;
    const carte = new CarteMapLibre({ container: conteneur.current, style: STYLE_FOND, center: [2.5, 46.6], zoom: 5, attributionControl: { compact: true }, cooperativeGestures: mobile() });
    carte.addControl(new NavigationControl({ showCompass: false }), "bottom-right");
    const resize = new ResizeObserver(() => carte.resize()); resize.observe(conteneur.current);
    const noeud = document.createElement("div"), aide = document.createElement("div");
    const bulle = new Popup({ closeButton: true, closeOnClick: false, maxWidth: "320px", offset: 18, anchor: "bottom", className: "bulle-eval" }).setDOMContent(noeud);
    const info = new Popup({ closeButton: false, closeOnClick: false, offset: 8 }).setDOMContent(aide);
    let fermeture = false, annule = false, opacites = null, degagementPrevu = false, attenteMouvement = false;
    const fermer = () => { fermeture = true; bulle.remove(); fermeture = false; };
    bulle.on("close", () => { if (!fermeture && !mobile()) actuel.current.fermerResultat(); });
    function degager() {
      if (annule) return;
      // Plusieurs changements React peuvent arriver dans la même image : une seule correction de caméra suffit.
      if (carte.isMoving()) {
        if (!attenteMouvement) { attenteMouvement = true; carte.once("moveend", () => { attenteMouvement = false; degager(); }); }
        return;
      }
      if (degagementPrevu) return;
      degagementPrevu = true;
      requestAnimationFrame(() => {
        degagementPrevu = false;
        if (annule) return;
        if (carte.isMoving()) { degager(); return; }
        const el = bulle.getElement(); if (!el) return;
        const b = el.getBoundingClientRect(), c = carte.getContainer().getBoundingClientRect(), marge = mobile() ? 64 : 84;
        const dy = b.top - c.top < marge - 1 ? b.top - c.top - marge : 0, legende = document.querySelector(".legende")?.getBoundingClientRect();
        const gauche = legende?.width && b.bottom - dy > legende.top ? legende.right + 12 : c.left + 16, droite = c.right - 16;
        const dx = b.left < gauche ? b.left - gauche : b.right > droite ? b.right - droite : 0;
        if (dx || dy) carte.panBy([dx, dy], { duration: calme() ? 0 : 400 });
      });
    }
    // Le portail peut grandir après l'ouverture (réponse de l'API, polices) : la bulle suit sa taille réelle.
    const tailleBulle = new ResizeObserver(degager); tailleBulle.observe(noeud);
    travail.carte.current = {
      carte, calme, fermer, degager,
      centrer(lat, lon) { carte.easeTo({ center: [lon, lat], zoom: Math.max(carte.getZoom(), 13.4), padding: mobile() ? {} : { top: 80, bottom: 80, left: 0, right: 0 }, duration: calme() ? 0 : 500 }); },
      cadrerPoint(p) { carte.jumpTo({ center: [p.lon, p.lat], zoom: 14.5 }); },
      cadrerCentre(center) { carte.jumpTo({ center, zoom: 12 }); },
      cadrerVille(emprise) { const [s, o, n, e] = emprise; carte.fitBounds([[o, s], [e, n]], { padding: mobile() ? 24 : { top: 90, right: 40, bottom: 40, left: 40 }, duration: 0 }); },
    };
    objets.current = { carte, bulle, info, noeud, fermer, degager,
      attenuer(oui) {
        if (oui && !opacites) { opacites = ATTENUES.map(([c, p]) => carte.getPaintProperty(c, p)); ATTENUES.forEach(([c, p]) => carte.setPaintProperty(c, p, 0.12)); }
        else if (!oui && opacites) { ATTENUES.forEach(([c, p], k) => carte.setPaintProperty(c, p, opacites[k])); opacites = null; }
        carte.getContainer().classList.toggle("focus", oui);
      } };
    setPortails({ noeud, aide });
    function lieuSous(pt) {
      const s = actuel.current.courant.current, couches = ["lieu", "voisins", "locaux", "concurrents", "epiceries"].filter((id) => carte.getLayer(id) && carte.getLayoutProperty(id, "visibility") !== "none");
      const proximite = (f) => { const q = carte.project(f.geometry.coordinates); return Math.hypot(q.x - pt.x, q.y - pt.y); };
      const trouves = carte.queryRenderedFeatures([[pt.x - 6, pt.y - 6], [pt.x + 6, pt.y + 6]], { layers: couches }).sort((a, b) => proximite(a) - proximite(b));
      for (const f of trouves) {
        const i = f.properties.i, v = s.ville;
        if (f.layer.id === "lieu" && s.focus) return s.focus;
        if (f.layer.id === "voisins" && s.focus) { const x = voisinsDe(s.focus, s)[i]; if (x) return lieuDe(x.c, x.genre, s.opportunites?.profil); }
        if (f.layer.id === "locaux" && v.locaux?.[i]) return lieuDe(v.locaux[i], "local");
        if (f.layer.id === "concurrents") { const c = modeProjet(s.projet) ? s.opportunites?.concurrents?.[i] : v.concurrents[i]; if (c) return lieuDe(c, modeProjet(s.projet) ? "rival" : "resto", s.opportunites?.profil); }
        if (f.layer.id === "epiceries" && v.epiceries?.[i]) return lieuDe(v.epiceries[i], "epicerie");
      }
      return null;
    }
    carte.on("load", () => {
      if (annule) return;
      ajouterCouchesDonnees(carte);
      // Les tests de bout en bout pilotent la vraie carte, une fois ses couches disponibles.
      window.carte = carte;
      actuel.current.maj({ cartePrete: true }); actuel.current.chargerNotes();
      for (const couche of ["concurrents", "epiceries", "locaux", "voisins", "lieu", "loin-centre"]) {
        carte.on("mouseenter", couche, (e) => {
          carte.getCanvas().style.cursor = "pointer";
          if (couche === "loin-centre") {
            const loin = actuel.current.courant.current.voronoi?.plus_loin;
            if (loin) { setSurvol({ nom: "Le point le plus loin", type: `${metres(loin.r)} du concurrent le plus proche · cliquez pour le noter` }); info.setLngLat([loin.lon, loin.lat]).addTo(carte); }
            return;
          }
          if (!["concurrents", "epiceries"].includes(couche)) return;
          const p = e.features[0].properties;
          let cuisines = []; try { cuisines = JSON.parse(p.cuisines || "[]"); } catch { /* Une propriété ancienne peut manquer. */ }
          setSurvol({ nom: p.nom || "Épicerie", type: couche === "epiceries" ? "Épicerie, supérette" : `${LIBELLES_TYPES[p.amenity] || p.amenity}${cuisines.length ? `, cuisine ${cuisines.map(nomCuisine).join(", ")}` : ""}` });
          info.setLngLat(e.features[0].geometry.coordinates).addTo(carte);
        });
        carte.on("mouseleave", couche, () => { carte.getCanvas().style.cursor = ""; info.remove(); setSurvol(null); });
      }
      carte.on("click", (e) => {
        const t = actuel.current, s = t.courant.current;
        if (!s.ville) return;
        // Un clic sur le point le plus loin le note exactement, pas à quelques mètres près.
        const loin = s.voronoi?.plus_loin;
        if (loin && carte.getLayoutProperty("loin-centre", "visibility") !== "none") {
          const q = carte.project([loin.lon, loin.lat]);
          if (Math.hypot(q.x - e.point.x, q.y - e.point.y) < 14) { if (s.focus) t.fermerResultat(); t.inspecter(loin.lat, loin.lon); return; }
        }
        const lieu = lieuSous(e.point);
        if (lieu) { if (s.focus?.donnee === lieu.donnee) t.fermerResultat(); else t.maj({ focus: lieu, selection: null, astuce: false }); }
        else if (s.focus) t.fermerResultat();
        else t.inspecter(e.lngLat.lat, e.lngLat.lng);
      });
    });
    const changerMedia = () => setTelephone(mobile()); media.addEventListener("change", changerMedia);
    return () => {
      annule = true; media.removeEventListener("change", changerMedia); resize.disconnect(); tailleBulle.disconnect();
      marqueurs.current.forEach((m) => m.remove()); marqueurs.current.clear();
      fermer(); info.remove(); carte.remove(); if (window.carte === carte) delete window.carte;
      travail.carte.current = null; objets.current = null;
    };
  }, []);

  const s = travail.etat, p = s.projet;
  useEffect(() => {
    if (!s.cartePrete || !s.ville || !objets.current?.carte.getLayer("commune")) return;
    const carte = objets.current.carte, v = s.ville;
    source(carte, "carreaux", v.carreaux); source(carte, "commune", { type: "Feature", geometry: v.contour, properties: {} });
    source(carte, "epiceries", points(v.epiceries, (x, i) => ({ nom: x.nom, i })));
    source(carte, "locaux", points(v.locaux, (x, i) => ({ i })));
  }, [s.cartePrete, s.ville]);
  useEffect(() => {
    if (!s.cartePrete || !p || !objets.current?.carte.getLayer("commune")) return;
    const carte = objets.current.carte;
    source(carte, "concurrents", modeProjet(p) ? points(s.opportunites?.concurrents, (c, i) => ({ i, nom: c.nom || s.opportunites?.profil?.libelle || "Concurrent", amenity: s.opportunites?.profil?.libelle || "Concurrent", cuisines: "[]", actif: true }))
      : concurrentsGeojson(s.ville?.concurrents || [], s.types, p.cuisine));
    source(carte, "reseau", points(p.reseau, (r) => ({ nom: r.nom })));
  }, [s.cartePrete, s.ville, s.types, p?.cuisine, p?.activite, p?.reseau, s.opportunites]);
  // Le diagramme de Voronoï des concurrents du projet : zones, triangulation, plus grand cercle vide et son centre.
  useEffect(() => {
    if (!s.cartePrete || !objets.current?.carte.getLayer("voronoi-zones")) return;
    const carte = objets.current.carte, v = modeProjet(p) ? s.voronoi : null, loin = v?.plus_loin;
    source(carte, "voronoi-zones", v?.cellules || vide);
    source(carte, "delaunay", v ? { type: "Feature", geometry: v.delaunay, properties: {} } : vide);
    source(carte, "loin", loin ? cercle(loin.lat, loin.lon, loin.r) : vide);
    source(carte, "loin-centre", loin ? { type: "Feature", geometry: { type: "Point", coordinates: [loin.lon, loin.lat] }, properties: {} } : vide);
  }, [s.cartePrete, s.voronoi, p?.activite]);
  useEffect(() => {
    if (!s.cartePrete || !objets.current?.carte.getLayer("commune")) return;
    const carte = objets.current.carte, projet = modeProjet(p), voir = (oui) => (oui ? "visible" : "none");
    carte.setLayoutProperty("carreaux", "visibility", s.fond === "habitants" ? "visible" : "none");
    carte.setLayoutProperty("notes", "visibility", s.fond === "notes" ? "visible" : "none"); source(carte, "notes", s.notes || vide);
    for (const id of ["voronoi-zones", "voronoi-bords"]) carte.setLayoutProperty(id, "visibility", voir(projet && s.fond === "voronoi"));
    carte.setLayoutProperty("delaunay", "visibility", voir(projet && s.coches.has("delaunay")));
    for (const id of ["loin", "loin-bord", "loin-centre"]) carte.setLayoutProperty(id, "visibility", voir(projet && s.coches.has("loin")));
    const coches = s.coches;
    if (modeProjet(p)) carte.setFilter("concurrents", coches.has("rivaux") ? null : ["==", ["get", "i"], -1]);
    else {
      const genres = ["restaurant", "fast_food", "cafe"].filter((g) => coches.has(g));
      carte.setFilter("concurrents", ["any", ["in", ["get", "amenity"], ["literal", genres]], ...(coches.has("restaurant") ? [["!", ["in", ["get", "amenity"], ["literal", ["fast_food", "cafe"]]]]] : [])]);
    }
    carte.setLayoutProperty("epiceries", "visibility", !modeProjet(p) && coches.has("epicerie") ? "visible" : "none");
    carte.setLayoutProperty("locaux", "visibility", coches.has("locaux") ? "visible" : "none");
  }, [s.cartePrete, s.fond, s.notes, s.coches, p?.activite]);
  useEffect(() => {
    if (!s.cartePrete || !p || !objets.current?.carte.getLayer("commune")) return;
    const o = objets.current, carte = o.carte, ev = evaluationSelection(s), rayon = zoneConcurrence(p, s.opportunites);
    o.attenuer(Boolean(s.focus));
    source(carte, "capture", vide);
    // Adresse notée d'un projet : ses liens de Delaunay vers ses concurrents voisins, et la zone du concurrent qui la sert aujourd'hui.
    const rivaux = s.opportunites?.concurrents || [], vor = !s.focus && modeProjet(p) && ev?.percentile != null && ev.voronoi_voisins;
    source(carte, "liens-delaunay", vor ? { type: "FeatureCollection", features: ev.voronoi_voisins.filter((j) => rivaux[j]).map((j) => (
      { type: "Feature", geometry: { type: "LineString", coordinates: [[ev.lon, ev.lat], [rivaux[j].lon, rivaux[j].lat]] }, properties: {} })) } : vide);
    source(carte, "zone-actuelle", vor && s.voronoi?.cellules.features[ev.plus_proche_i] || vide);
    if (s.focus) {
      const f = s.focus, voisins = voisinsDe(f, s);
      source(carte, "cellule", vide); source(carte, "comptes", vide); source(carte, "zone", cercle(f.lat, f.lon, rayon));
      source(carte, "voisins", points(voisins.map((x) => x.c), (c, i) => ({ i, amenity: voisins[i].genre === "epicerie" ? "epicerie" : c.amenity })));
      source(carte, "lieu", { type: "Feature", geometry: { type: "Point", coordinates: [f.lon, f.lat] }, properties: {} });
    } else {
      source(carte, "voisins", vide); source(carte, "lieu", vide);
      const pret = ev?.percentile != null;
      source(carte, "cellule", !pret ? vide : modeProjet(p) && ev.cellule?.coordinates?.length ? { type: "Feature", geometry: ev.cellule, properties: {} } : cercle(ev.lat, ev.lon, 300));
      source(carte, "zone", pret ? cercle(ev.lat, ev.lon, rayon) : vide);
      source(carte, "comptes", pret ? points(comparables(s).filter((c) => distanceM(ev.lat, ev.lon, c.lat, c.lon) <= rayon), () => ({})) : vide);
    }
  }, [s.cartePrete, s.selection, s.essais, s.evaluations, s.suggestions, s.focus, s.types, s.ville, p?.activite, p?.cuisine, p?.rayon_concurrence, s.opportunites, s.voronoi]);
  const [icones, setIcones] = useState([]);
  useEffect(() => {
    if (!p) return;
    const carte = objets.current?.carte;
    if (!carte) return;
    const liste = [
      ...p.adresses.map((a) => ({ ...a, genre: "adresse", cle: a.id, percentile: s.evaluations.get(a.id)?.percentile })),
      ...(s.suggestions?.sites || []).map((a, i) => ({ ...a, id: `suggestion-${i}`, genre: "suggestion", cle: i })),
      ...s.essais.map((a) => ({ ...a, genre: "essai", cle: a.id })),
    ], vus = new Set(), portailsIcones = [];
    for (const point of liste) {
      const id = `${point.genre}:${point.id}`; vus.add(id);
      let m = marqueurs.current.get(id);
      if (!m) {
        const el = document.createElement("button"); el.type = "button"; el.className = `pastille pastille-${point.genre}`;
        m = reperer(carte, el, [point.lon, point.lat]); marqueurs.current.set(id, m);
        el.addEventListener("click", (e) => {
          e.stopPropagation(); const t = actuel.current;
          if (point.genre !== "essai") { t.basculerPanneau(true); t.montrerOnglet(point.genre === "adresse" ? "adresses" : "suggestions"); }
          t.selectionner(point.genre === "essai" ? "point" : point.genre, point.cle, point.genre !== "essai");
        });
        eclore(el, point.genre === "suggestion" ? Math.min(180, point.cle * 35) : 0);
        // L'aide partagée dure 520 ms ; on borne les animations des pastilles à 500 ms sur cette page.
        el.getAnimations().forEach((a) => a.effect?.updateTiming({ duration: 320 }));
      }
      const el = m.pastille, note = point.percentile != null;
      el.dataset.id = point.id;
      el.setAttribute("aria-current", String(s.selection?.genre === (point.genre === "essai" ? "point" : point.genre) && s.selection.cle === point.cle));
      if (point.genre === "adresse") {
        if (!m.icone) { m.icone = document.createElement("span"); m.chiffre = document.createElement("span"); el.append(m.icone, m.chiffre); }
        portailsIcones.push({ id, noeud: m.icone }); m.chiffre.textContent = note ? sur10(point.percentile) : "";
        el.classList.toggle("avec-note", note); el.dataset.statut = point.statut; el.setAttribute("aria-label", `Mon adresse : ${point.libelle}`);
      } else if (point.genre === "suggestion") {
        el.textContent = String(point.cle + 1); el.setAttribute("aria-label", point.population_nette == null ? `Emplacement ${point.cle + 1} : note ${sur10(point.percentile ?? 0)} sur 10` : `Suggestion ${point.cle + 1} : ${nombre.format(point.population_nette)} clients potentiels`);
      } else {
        el.textContent = note ? sur10(point.percentile) : point.erreur ? "…" : "";
        if (note || point.erreur) el.dataset.niveau = note ? verdict(point.percentile).niveau : ""; else delete el.dataset.niveau;
        el.setAttribute("aria-label", point.erreur || (note ? `Note ${sur10(point.percentile)} sur 10${point.libelle ? ` : ${point.libelle}` : ""}` : "Point testé, calcul en cours"));
      }
    }
    marqueurs.current.forEach((m, id) => { if (!vus.has(id)) { m.remove(); marqueurs.current.delete(id); } });
    setIcones(portailsIcones);
  }, [p?.adresses, s.evaluations, s.suggestions, s.essais, s.selection]);
  useEffect(() => {
    const o = objets.current; if (!o) return;
    const ev = s.selection?.genre === "point" ? evaluationSelection(s) : null, point = s.focus || ev;
    if (point && !telephone) {
      o.bulle.setLngLat([point.lon, point.lat]); if (!o.bulle.isOpen()) o.bulle.addTo(o.carte); o.degager();
    } else o.fermer();
    if (point && telephone) requestAnimationFrame(() => document.getElementById("resultat-mobile")?.scrollIntoView({ block: "start", behavior: calme() ? "auto" : "smooth" }));
  }, [telephone, s.selection, s.focus, s.essais]);
  return { telephone, portails, survol,
    icones: icones.map((x) => createPortal(<BookmarkSimple weight="fill" aria-hidden="true" />, x.noeud, x.id)),
    survolerEssai(id, oui) { marqueurs.current.get(`essai:${id}`)?.pastille.classList.toggle("survol", oui); },
    couleur: COULEURS_LIEUX };
}
