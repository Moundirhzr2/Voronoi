import { useRef } from "react";
import { motion, useInView } from "motion/react";
import { CaretDown } from "@phosphor-icons/react";
import { SORTIE } from "../lib/mouvement.js";
import { allerAuProjet } from "./allerAuProjet.js";
import { Compteur, Revele } from "./Revele.jsx";

const virgule = (v) => v.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const entier = (v) => `${Math.round(v)} %`;

/* Sur le terrain : deux vraies rues de Mulhouse, photo d'abord, la note en légende (elle défile quand la photo arrive). */
function Photo({ rang, src, largeur, hauteur, alt, lieu, note, detail, credit, lienCredit, classe = "" }) {
  const ref = useRef(null);
  const vue = useInView(ref, { once: true, amount: 0.4 });
  return (
    <Revele as="figure" rang={rang} className={`photo ${classe}`} ref={ref}>
      <div className="photo-cadre">
        <img src={src} width={largeur} height={hauteur} loading="lazy" decoding="async" alt={alt} />
      </div>
      <figcaption>
        <span className="photo-lieu">{lieu}</span>
        <span className="photo-note"><Compteur valeur={note} format={virgule} actif={vue} duree={1.2} /><small>/10</small></span>
        <span className="photo-detail">{detail}</span>
        <a className="photo-credit" href={lienCredit} target="_blank" rel="noopener">{credit}</a>
      </figcaption>
    </Revele>
  );
}

export function Terrain() {
  return (
    <section className="terrain" id="terrain" aria-labelledby="terrain-titre" tabIndex={-1}>
      <Revele className="section-tete">
        <h2 id="terrain-titre">Une rue animée se voit dans la note.</h2>
        <p>Deux adresses de Mulhouse, notées pour un restaurant de passage.</p>
      </Revele>
      <div className="terrain-grille">
        <Photo rang={0} largeur={1280} hauteur={768}
          src="https://upload.wikimedia.org/wikipedia/commons/thumb/e/eb/Mulhouse%2C_Alsace%2C_Rue_du_Sauvage_%2832701038458%29.jpg/1280px-Mulhouse%2C_Alsace%2C_Rue_du_Sauvage_%2832701038458%29.jpg"
          alt="La rue du Sauvage à Mulhouse : rue piétonne avec des passants, des boutiques et des terrasses, le clocher du temple Saint-Étienne au fond."
          lieu="12 rue du Sauvage" note={9.7} detail={"144 commerces et 11 arrêts de tram ou de bus à moins de 300 m."}
          credit="Photo Jorge Franganillo, CC BY 2.0" lienCredit="https://commons.wikimedia.org/wiki/File:Mulhouse,_Alsace,_Rue_du_Sauvage_(32701038458).jpg" />
        <Photo rang={1} classe="photo-petite" largeur={1280} hauteur={731}
          src="https://upload.wikimedia.org/wikipedia/commons/thumb/2/2c/Place_de_la_R%C3%A9union%2C_Mulhouse%2C_2026.jpg/1280px-Place_de_la_R%C3%A9union%2C_Mulhouse%2C_2026.jpg"
          alt="La place de la Réunion à Mulhouse : façades peintes et terrasses de café sous de grands parasols."
          lieu="Place de la Réunion" note={9.5} detail={"245 commerces autour, mais un restaurant déjà à 16 m."}
          credit="Photo Antimuonium, CC BY-SA 4.0" lienCredit="https://commons.wikimedia.org/wiki/File:Place_de_la_R%C3%A9union,_Mulhouse,_2026.jpg" />
      </div>
    </section>
  );
}

/* Preuve : le chiffre en grand (le seul moment typographique fort de la page), la vraie répartition des 296 ouvertures
   à côté. Le graphique se construit tranche par tranche, dans l'ordre des notes ; le 47 % défile en même temps. */
const BARRES = [[15, "0 à 1", 9, "3,0", "3"], [18.5, "1 à 2", 11, "3,7"], [35.5, "2 à 3", 21, "7,1"], [39, "3 à 4", 23, "7,8"], [39, "4 à 5", 23, "7,8"],
  [61, "5 à 6", 36, "12,2"], [59, "6 à 7", 35, "11,8"], [86, "7 à 8", 51, "17,2", "17", true], [86, "8 à 9", 51, "17,2", "17", true], [61, "9 à 10", 36, "12,2", "12", true]];
export function Preuve() {
  const ref = useRef(null);
  const vue = useInView(ref, { once: true, amount: 0.4 });
  return (
    <section className="preuve" id="preuve" aria-labelledby="preuve-titre" tabIndex={-1} ref={ref}>
      <Revele className="preuve-texte">
        <h2 id="preuve-titre">Vérifiée sur 296 vraies ouvertures.</h2>
        <p className="preuve-chiffre">
          <strong><Compteur valeur={47} format={entier} actif={vue} duree={1.4} /></strong>
          des restaurants ouverts entre 2022 et 2025 à Mulhouse, Colmar et Strasbourg étaient dans les 30&nbsp;% d'emplacements les mieux notés de leur ville. Le hasard en placerait 30&nbsp;%.
        </p>
        <p>Chaque ville a été notée par un modèle qui ne l'avait jamais vue : de 40&nbsp;% à Strasbourg à 61&nbsp;% à Colmar.</p>
      </Revele>
      <Revele as="figure" rang={1} className="graphe">
        <div className="graphe-zone" role="img" aria-label="Part des 296 ouvertures par tranche de note sur 10 : de 0 à 1, 3 % ; de 1 à 2, 4 % ; de 2 à 3, 7 % ; de 3 à 4, 8 % ; de 4 à 5, 8 % ; de 5 à 6, 12 % ; de 6 à 7, 12 % ; de 7 à 8, 17 % ; de 8 à 9, 17 % ; de 9 à 10, 12 %. Au hasard, chaque tranche en aurait 10 %.">
          <motion.div className="graphe-barres" initial="cache" animate={vue ? "vu" : "cache"}
            variants={{ vu: { transition: { staggerChildren: 0.06, delayChildren: 0.1 } } }}>
            {BARRES.map(([h, tranche, n, part, etiquette, haute]) => (
              <motion.span key={tranche} className={`barre${haute ? " haute" : ""}`} style={{ "--h": `${h}%` }} title={`Note de ${tranche} : ${n} ouvertures (${part} %)`}
                variants={{ cache: { scaleY: 0 }, vu: { scaleY: 1, transition: { duration: 0.7, ease: SORTIE } } }}>
                {etiquette && <span className="barre-valeur">{etiquette}&nbsp;%</span>}
              </motion.span>
            ))}
          </motion.div>
          <span className="graphe-hasard" style={{ "--h": "50%" }}><span>Au hasard : 10&nbsp;% par tranche</span></span>
        </div>
        <div className="graphe-axe" aria-hidden="true">
          {BARRES.map(([, tranche]) => <span key={tranche}>{tranche.replace(" à ", "-")}</span>)}
        </div>
        <figcaption>Part des 296 ouvertures selon la note de leur emplacement, de 0 à 10. Les trois tranches les mieux notées en réunissent 47&nbsp;%.</figcaption>
      </Revele>
    </section>
  );
}

const QUESTIONS = [
  ["Que veut dire la note sur 10 ?", "C'est le rang de l'adresse dans sa ville. 9,4 veut dire que l'endroit fait mieux que 94 % des emplacements de la commune. Ce n'est pas une prévision de chiffre d'affaires."],
  ["Comment est-elle calculée ?", "Selon votre activité : clients à portée (modèle de Huff), concurrents directs autour, animation de la rue, commerces voisins utiles. La note des restaurants a été vérifiée sur 296 vraies ouvertures, pas encore celle des autres activités."],
  ["Les « locaux libres » sont-ils à louer ?", "Pas forcément. Ce sont des restaurants fermés depuis moins de deux ans sans repreneur connu, et des commerces signalés vides. Vérifiez toujours sur place."],
  ["D'où viennent les données ?", "De sources publiques : OpenStreetMap pour les restaurants, commerces et arrêts, l'Insee pour les habitants, le registre SIRENE pour les entreprises, l'IGN pour les adresses."],
  ["Quelles villes ?", "Toute commune de France métropolitaine. La première ouverture d'une ville rassemble ses données et prend une à trois minutes ; ensuite, quelques secondes."],
  ["Faut-il un compte ?", "Non. Chaque recherche est enregistrée sur le serveur et ce navigateur garde son lien. Copiez-le pour l'ouvrir ailleurs ou la partager."],
];
export function Questions() {
  return (
    <section className="questions" id="questions" aria-labelledby="questions-titre" tabIndex={-1}>
      <Revele className="section-tete">
        <h2 id="questions-titre">Avant de vous fier à la note</h2>
        <p>Ce que la note dit, ce qu'elle ne dit pas, et d'où viennent les données.</p>
        <a className="lien-action" href="#contact">Poser une autre question</a>
      </Revele>
      <Revele rang={1} className="questions-liste">
        {QUESTIONS.map(([question, reponse], i) => (
          <details key={question} className="question" open={i === 0 ? true : undefined}>
            <summary><CaretDown weight="bold" aria-hidden="true" />{question}</summary>
            <p>{reponse}</p>
          </details>
        ))}
      </Revele>
    </section>
  );
}

/* Pied de page : trois colonnes (la marque, les sources, la page), puis une bande légale. */
export function Pied() {
  return (
    <footer className="pied-accueil">
      <div className="pied-colonnes">
        <div className="pied-marque">
          <span className="marque" translate="no">Terroir</span>
          <p>Dites ce que vous voulez ouvrir, Terroir vous montre où.</p>
          <a className="bouton-principal" href="#projet-form" onClick={allerAuProjet}>Décrire mon projet</a>
        </div>
        <div>
          <h2>Sources</h2>
          <ul>
            <li>Commerces et arrêts : © contributeurs OpenStreetMap (ODbL)</li>
            <li>Habitants : Insee, Filosofi 2021, carreaux de 200&nbsp;m</li>
            <li>Ouvertures et fermetures : registre SIRENE</li>
            <li>Adresses : IGN Géoplateforme</li>
            <li>Photos : Jorge Franganillo (CC BY 2.0) et Antimuonium (CC BY-SA 4.0), via Wikimedia Commons</li>
          </ul>
        </div>
        <div>
          <h2>Sur cette page</h2>
          <ul>
            <li><a href="#terrain">Exemples à Mulhouse</a></li>
            <li><a href="#methode">Comment ça marche</a></li>
            <li><a href="#preuve">Vérification sur 296 ouvertures</a></li>
            <li><a href="#tarifs">Tarifs</a></li>
            <li><a href="#questions">Questions</a></li>
            <li><a href="#contact">Contact</a></li>
          </ul>
        </div>
      </div>
      <p className="pied-legal">Terroir est gratuit et sans compte. Ses données sont publiques : vérifiez toujours sur place avant de signer un bail.</p>
    </footer>
  );
}
