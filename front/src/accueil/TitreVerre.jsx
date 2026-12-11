import { motion } from "motion/react";
import { RESSORT } from "../lib/mouvement.js";

// Le mot dessiné dans un repère fixe de 1000 × 150 : 130 px, espacé de 0,3 em. Le centre est décalé de la moitié de
// l'espacement, que le navigateur ajoute aussi après la dernière lettre.
const MOT = "TERROIR";
const Mot = (props) => <text x="519.5" y="118" textAnchor="middle" {...props}>{MOT}</text>;

/* Le nom en verre griotte, en un seul dessin SVG, sur la carte :
   - une ombre douce calculée hors des lettres (elle ne salit pas le verre) ;
   - le verre : un dégradé griotte transparent, plus clair en haut (le reflet) : la carte se voit à travers ;
   - un biseau calculé sur la forme pleine (bord clair en haut à gauche, sombre en bas à droite) : un contour tracé
     ferait apparaître les chevauchements internes des lettres de la police variable (le R).
   Couleurs et opacités des ombres sont en CSS (accueil.css), pour les régler par taille d'écran. */
export default function TitreVerre() {
  return (
    <motion.span className="titre-verre" aria-hidden="true" translate="no"
      initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ ...RESSORT, delay: 0.1 }}>
      <svg className="titre-traits" viewBox="0 0 1000 150" focusable="false">
        <defs>
          <linearGradient id="titre-teinte" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="teinte-haut" />
            <stop offset=".46" className="teinte-milieu" />
            <stop offset=".54" className="teinte-coeur" />
            <stop offset="1" className="teinte-bas" />
          </linearGradient>
          <filter id="titre-ombre" x="-10%" y="-50%" width="120%" height="200%">
            <feOffset in="SourceAlpha" dy="10" />
            <feGaussianBlur stdDeviation="9" result="flou" />
            <feFlood className="titre-ombre-couleur" />
            <feComposite in2="flou" operator="in" result="ombre" />
            <feComposite in="ombre" in2="SourceAlpha" operator="out" />
          </filter>
          <filter id="titre-biseau" x="-5%" y="-20%" width="110%" height="140%">
            <feOffset in="SourceAlpha" dx="1.6" dy="1.8" result="versLeBas" />
            <feComposite in="SourceAlpha" in2="versLeBas" operator="out" result="bordHaut" />
            <feFlood floodColor="#fff" />
            <feComposite in2="bordHaut" operator="in" result="clair" />
            <feOffset in="SourceAlpha" dx="-1.4" dy="-1.6" result="versLeHaut" />
            <feComposite in="SourceAlpha" in2="versLeHaut" operator="out" result="bordBas" />
            <feFlood className="titre-bord-sombre" floodColor="#5c0f24" />
            <feComposite in2="bordBas" operator="in" result="sombre" />
            <feMerge><feMergeNode in="sombre" /><feMergeNode in="clair" /></feMerge>
          </filter>
        </defs>
        <Mot filter="url(#titre-ombre)" />
        <Mot fill="url(#titre-teinte)" />
        <Mot filter="url(#titre-biseau)" />
      </svg>
    </motion.span>
  );
}
