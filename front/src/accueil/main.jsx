import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import "../styles/polices.css";
import "../styles/style.css";
import "./accueil.css";
import Accueil from "./Accueil.jsx";

// « reducedMotion="user" » : si le système demande moins d'animations, Motion saute les déplacements
// et ne garde que les fondus ; chaque élément finit dans son état final.
createRoot(document.getElementById("racine")).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <Accueil />
    </MotionConfig>
  </StrictMode>,
);
