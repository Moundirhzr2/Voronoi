import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import "maplibre-gl/dist/maplibre-gl.css";
import "../styles/polices.css";
import "../styles/style.css";
import App from "./App.jsx";

// Une racine unique : les bulles MapLibre restent dans le même arbre React grâce aux portails.
createRoot(document.getElementById("racine")).render(<MotionConfig reducedMotion="user"><App /></MotionConfig>);
