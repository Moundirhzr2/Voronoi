// Logique pure partagée par l'accueil et la carte : formats français, verdicts, étiquettes d'un projet, filtre des concurrents.
import { test } from "node:test";
import assert from "node:assert/strict";
import { accord, metres, pucesProjet, sur10, verdict } from "../src/lib/format.js";
import { cercle, correspond } from "../src/lib/donnees.js";

const espace = (t) => t.replace(/[  ]/g, " ");

test("accord : 0 et 1 au singulier, milliers séparés", () => {
  assert.equal(accord(0, "commerce"), "0 commerce");
  assert.equal(accord(1, "arrêt"), "1 arrêt");
  assert.equal(espace(accord(1200, "habitant")), "1 200 habitants");
  assert.equal(accord(3, "lieu", "lieux"), "3 lieux");
});

test("metres et sur10", () => {
  assert.equal(metres(640), "640 m");
  assert.equal(metres(1500), "1,5 km");
  assert.equal(sur10(97), "9,7");
  assert.equal(sur10(100), "9,9");
});

test("verdict selon le rang dans la ville", () => {
  assert.deepEqual([95, 75, 50, 10].map((p) => verdict(p).niveau), [4, 3, 2, 1]);
});

test("pucesProjet : activité, cuisine, clientèle, gamme et lieu dans l'ordre", () => {
  assert.deepEqual(pucesProjet({ cuisine: ["japanese"], clientele: ["etudiants"], gamme: "bas", lieu: "passage" }, "Restaurant"),
    ["Restaurant", "Cuisine japonaise", "Étudiants", "Petits prix", "Lieu de passage"]);
  assert.deepEqual(pucesProjet({ cuisine: "pizza, kebab" }, "Restaurant"), ["Restaurant", "Cuisine pizza"]);
  assert.deepEqual(pucesProjet({}, "Boulangerie"), ["Boulangerie"]);
});

test("correspond : OU dans un filtre, ET entre filtres, sans casse", () => {
  const sushi = { amenity: "Restaurant", cuisines: ["Sushi"] };
  assert.equal(correspond(sushi, new Set(), ""), true);
  assert.equal(correspond(sushi, new Set(["restaurant", "cafe"]), "sushi"), true);
  assert.equal(correspond(sushi, new Set(["cafe"]), ""), false);
  assert.equal(correspond(sushi, new Set(["restaurant"]), "pizza"), false);
});

test("cercle fermé de 65 points, au bon rayon", () => {
  const anneau = cercle(47.75, 7.34, 300).geometry.coordinates[0];
  assert.equal(anneau.length, 65);
  assert.deepEqual(anneau[0], anneau[64].map((v, i) => (Math.abs(v - anneau[0][i]) < 1e-12 ? anneau[0][i] : v)));
  assert.ok(Math.abs((anneau[16][1] - 47.75) * 111320 - 300) < 1);
});
