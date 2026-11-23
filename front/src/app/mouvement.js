import { RESSORT, RESSORT_VIF } from "../lib/mouvement.js";

// Motion ignore « duration » si stiffness/damping sont fournis : on conserve leur amortissement,
// puis on laisse le moteur ajuster la raideur pour finir dans le budget de cette page.
const borner = ({ type, stiffness, damping, mass = 1 }, duration) => ({ type, duration, bounce: 1 - damping / (2 * Math.sqrt(stiffness * mass)) });
export const ressort = borner(RESSORT, 0.4);
export const vif = borner(RESSORT_VIF, 0.3);
