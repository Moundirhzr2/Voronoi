"""Opportunités commerciales : demande probabiliste et comparaison locale des sites."""

from collections import OrderedDict
from threading import Lock

import numpy as np

import activites
from donnees import VERS_METRES, VERS_WGS84
import score


cache = OrderedDict()
verrou_cache = Lock()


def percentile(valeurs, reference):
    """Exclure les égalités, comme les notes historiques de la commune."""
    return (100 * np.searchsorted(np.sort(np.round(reference, 9)), np.round(valeurs, 9), side="left")
            / len(reference) if len(reference) else np.zeros(len(valeurs)))


def _positions(lieux):
    # Une reprojection aller-retour ne doit pas départager deux sites confondus.
    return np.round(np.array([(p["x"],p["y"]) if "x" in p and "y" in p else VERS_METRES.transform(p["lon"],p["lat"])
                              for p in lieux], dtype=float).reshape(-1,2),5)


def _compter(points, positions, rayon):
    nombres = np.zeros(len(points))
    for debut in range(0,len(points),256):
        bloc = points[debut:debut+256]
        for premier in range(0,len(positions),1024):
            sites = positions[premier:premier+1024]
            distances = np.hypot(bloc[:,0,None]-sites[:,0],bloc[:,1,None]-sites[:,1])
            nombres[debut:debut+len(bloc)] += np.count_nonzero(distances<=rayon,axis=1)
    return nombres


def _correspond(tag, filtres):
    return any(tag==f or f.endswith('=*') and tag.startswith(f[:-1]) for f in filtres)


def preparer(ville, profil, cuisine=()):
    """Préparer la concurrence et la demande une seule fois par configuration."""
    concurrents = [p for p in ville.lieux if p["t"] in profil["concurrents"]]
    repli = False
    if cuisine and profil["cuisines"]:
        specialises = [p for p in concurrents if set(p.get("c",[])).intersection(cuisine)]
        repli = len(specialises)<3
        if not repli:
            concurrents = specialises
    positions = _positions(concurrents)
    population = np.round(np.column_stack((ville.population_x,ville.population_y)),5)
    log_somme = np.full(len(population),-np.inf)
    distance_proche = np.full(len(population),np.inf)
    rayon, beta = profil["rayon"], profil["beta"]
    for debut in range(0,len(population),512):
        bloc = population[debut:debut+512]
        for premier in range(0,len(positions),1024):
            sites = positions[premier:premier+1024]
            distances = np.hypot(bloc[:,0,None]-sites[:,0],bloc[:,1,None]-sites[:,1])
            distance_proche[debut:debut+len(bloc)] = np.minimum(distance_proche[debut:debut+len(bloc)],distances.min(axis=1))
            termes = np.where(distances<=3*rayon,-beta*np.log(np.maximum(distances,75)),-np.inf)
            log_somme[debut:debut+len(bloc)] = np.logaddexp(log_somme[debut:debut+len(bloc)],np.logaddexp.reduce(termes,axis=1))
    poids_population = (sum(coef*(ville.population if c=="ind" else ville.profil.get(c,np.zeros(len(population))))
                            for c,coef in profil["segments"].items()) if ville.profil is not None else ville.population)
    tags = [p for p in ville.lieux if _correspond(p["t"],profil["complements"])]
    groupes = [ville.activite[g] for g in profil["complements"] if g in ville.activite]
    complements = np.unique(np.vstack([_positions(tags),*groupes]),axis=0)
    dans_commune = ville.contient(population)
    habitants_ville = float(ville.population[dans_commune].sum())
    ages = [c for c in profil["segments"] if c.startswith("ind_") and c!="ind_snv"]
    segment = (sum((ville.profil.get(c,np.zeros(len(population))) for c in ages),np.zeros(len(population)))
               if ages and ville.profil is not None else None)
    revenu = (ville.profil.get("ind_snv") if ville.profil is not None else None)
    poids = dict(profil["poids"])
    if revenu is not None and profil["revenu"]:
        supplement = abs(profil["revenu"])*.25
        poids = {c:v*(1-supplement) for c,v in poids.items()}
        poids["revenu"] = supplement
    return dict(ville=ville,profil=profil,concurrents=concurrents,positions=positions,
                population=population,poids_population=poids_population,log_somme=log_somme,
                distance_proche=distance_proche,complements=complements,segment=segment,revenu=revenu,
                poids=poids,repli=repli,references={
                    "revenu_moyen_ville":float(revenu[dans_commune].sum()/habitants_ville) if revenu is not None and habitants_ville else None,
                    "part_segment_ville":float(segment[dans_commune].sum()/habitants_ville) if segment is not None and habitants_ville else None,
                    "habitants_ville":habitants_ville,"lieux_types_disponibles":bool(ville.lieux),
                    "profil_disponible":ville.profil is not None,"repli_cuisine":repli})


def mesurer(etat, points):
    """Le modèle de Huff généralise la capture de Voronoï : quand bêta tend vers
    l'infini, le plus proche capte la demande (hors égalités et plancher de 75 m).
    La capture déterministe garde les distances réelles et exclut les égalités.
    Les deux axes sont découpés pour borner la mémoire des grandes communes.
    """
    points = np.round(np.asarray(points,dtype=float).reshape(-1,2),5)
    if not np.isfinite(points).all():
        raise score.ErreurScore("Les points doivent avoir des coordonnées finies.")
    ville, profil = etat["ville"], etat["profil"]
    rayon, beta = profil["rayon"], profil["beta"]
    noms = ("demande","voronoi","habitants_zone","jeunes","segment","revenu_total","concurrents_zone","pole","plus_proche")
    valeurs = {n:np.zeros(len(points)) for n in noms}
    valeurs["plus_proche"][:] = np.inf
    for debut in range(0,len(points),256):
        bloc = points[debut:debut+256]
        tranche = slice(debut,debut+len(bloc))
        for premier in range(0,len(etat["population"]),1024):
            population = etat["population"][premier:premier+1024]
            selection = slice(premier,premier+len(population))
            distances = np.hypot(bloc[:,0,None]-population[:,0],bloc[:,1,None]-population[:,1])
            zone = distances<=rayon
            capture = distances<=2*rayon
            log_attraction = -beta*np.log(np.maximum(distances,75))
            probabilite = np.exp(-np.logaddexp(0,etat["log_somme"][selection]-log_attraction))
            valeurs["demande"][tranche] += (probabilite*capture) @ etat["poids_population"][selection]
            valeurs["voronoi"][tranche] += (capture & (distances<etat["distance_proche"][selection])) @ ville.population[selection]
            valeurs["habitants_zone"][tranche] += zone @ ville.population[selection]
            if ville.profil is not None:
                valeurs["jeunes"][tranche] += zone @ ville.profil.get("ind_18_24",np.zeros(len(ville.population)))[selection]
            if etat["segment"] is not None:
                valeurs["segment"][tranche] += zone @ etat["segment"][selection]
            if etat["revenu"] is not None:
                valeurs["revenu_total"][tranche] += zone @ etat["revenu"][selection]
        for premier in range(0,len(etat["positions"]),1024):
            sites = etat["positions"][premier:premier+1024]
            distances = np.hypot(bloc[:,0,None]-sites[:,0],bloc[:,1,None]-sites[:,1])
            valeurs["concurrents_zone"][tranche] += np.count_nonzero(distances<=rayon,axis=1)
            valeurs["pole"][tranche] += np.count_nonzero(distances<=300,axis=1)
            valeurs["plus_proche"][tranche] = np.minimum(valeurs["plus_proche"][tranche],distances.min(axis=1))
    valeurs["pairs_300m"] = valeurs["pole"].copy()
    valeurs["pole"] = np.log1p(np.minimum(valeurs["pole"],10)) if profil["mode"]=="pole" else np.zeros(len(points))
    valeurs["passage"] = score.passage(ville,points)
    valeurs["activite"] = score.activite_autour(ville,points)
    valeurs["actifs"] = _compter(points,ville.activite["bureau"],400)
    valeurs["etude"] = _compter(points,ville.activite["etude"],500)
    valeurs["complements"] = _compter(points,etat["complements"],300)
    valeurs["revenu"] = np.divide(valeurs["revenu_total"],valeurs["habitants_zone"],
                                   out=np.zeros(len(points)),where=valeurs["habitants_zone"]>0)
    return valeurs


def noter(etat, valeurs, reference):
    """Tous les percentiles, y compris étudiants, utilisent la même référence urbaine."""
    composantes = {c:percentile(valeurs[c],reference[c]) for c in activites.COMPOSANTES if c!="etudiants"}
    etudiants = percentile(valeurs["etude"],reference["etude"])+percentile(valeurs["jeunes"],reference["jeunes"])
    ref_etudiants = percentile(reference["etude"],reference["etude"])+percentile(reference["jeunes"],reference["jeunes"])
    composantes["etudiants"] = percentile(etudiants,ref_etudiants)
    composantes["revenu"] = percentile(valeurs["revenu"],reference["revenu"])
    if etat["profil"]["revenu"]<0:
        composantes["revenu"] = 100-composantes["revenu"]
    total = sum(poids*composantes[c] for c,poids in etat["poids"].items())
    return total,composantes


def distribution(ville, activite, cuisine=(), clientele=(), gamme="", lieu=""):
    """Partager au plus seize configurations ; invalider aussi une ville rechargée."""
    profil = activites.profil(activite,clientele,gamme,lieu)
    cuisine = tuple(sorted(set(c.strip().casefold() for c in cuisine if c.strip())))
    cle = (ville.code,activite,cuisine,tuple(sorted(set(clientele))),gamme,lieu)
    with verrou_cache:
        if cle not in cache or cache[cle]["ville"] is not ville:
            etat = preparer(ville,profil,cuisine)
            grille = score.candidats_grille(ville)
            locaux = _positions(ville.locaux)
            locaux = locaux[ville.contient(locaux)]
            points = np.vstack((grille,locaux))
            points = np.round(points,5)
            valeurs = mesurer(etat,points)
            totaux,composantes = noter(etat,valeurs,valeurs)
            etat.update(points=points,valeurs=valeurs,totaux=totaux,composantes=composantes,n_grille=len(grille))
            cache[cle] = etat
            if len(cache)>16:
                cache.popitem(last=False)
        cache.move_to_end(cle)
        return cache[cle]


def _nombre(valeur):
    return f"{valeur:,.0f}".replace(',',' ')


def _accord(n, singulier, pluriel=None):
    """« 1 commerce », « 12 commerces » : en français, 0 et 1 restent au singulier."""
    return f"{_nombre(n)} {singulier if abs(n) < 2 else pluriel or singulier + 's'}"


def resultats(etat, points, valeurs, totaux, composantes):
    """Produire des explications françaises à partir des mesures réellement utilisées."""
    ville, profil = etat["ville"],etat["profil"]
    complements = ", ".join(dict.fromkeys(activites.NOMS_COMPLEMENTS.get(c, c.split("=")[-1]) for c in profil["complements"])) or "commerces voisins"
    notes = percentile(totaux,etat["totaux"])
    resultats = []
    for i,(x,y) in enumerate(points):
        lon,lat = VERS_WGS84.transform(float(x),float(y))
        distance = valeurs["plus_proche"][i]
        proche = float(distance) if np.isfinite(distance) else None
        voisins = (np.hypot(etat["positions"][:,0]-x,etat["positions"][:,1]-y))
        noms = [{"nom":etat["concurrents"][j].get("n") or "Sans nom","distance":round(float(voisins[j]),1)}
                for j in np.argsort(voisins,kind="stable")[:3]]
        habitants = valeurs["habitants_zone"][i]
        part = float(valeurs["segment"][i]/habitants) if etat["segment"] is not None and habitants else None
        revenu = float(valeurs["revenu"][i]) if etat["revenu"] is not None and habitants else None
        comptages = {g:int(v[i]) for g,v in valeurs["activite"].items()}
        titres = {"demande":"Clientèle potentielle", "passage":"Lieu de passage", "actifs":"Actifs à proximité",
                  "etudiants":"Étudiants à proximité", "complements":"Voisinage complémentaire",
                  "pole":"Pôle commercial", "revenu":"Niveau de vie"}
        textes = {
            "demande":f"≈ {_nombre(valeurs['demande'][i])} clients potentiels (modèle de Huff) ; {_nombre(valeurs['voronoi'][i])} habitants auraient ici leur établissement le plus proche.",
            "passage":f"{_accord(comptages['commerce'], 'commerce')} et {_accord(comptages['transport'], 'arrêt')} de tram ou de bus à moins de 300 m.",
            "actifs":f"{_accord(valeurs['actifs'][i], 'bureau ou entreprise', 'bureaux et entreprises')} à moins de 400 m.",
            "etudiants":f"{_accord(valeurs['etude'][i], 'école ou faculté', 'écoles ou facultés')} à moins de 500 m, {_accord(valeurs['jeunes'][i], 'habitant')} de 18 à 24 ans à moins de {profil['rayon']} m.",
            "complements":f"{_accord(valeurs['complements'][i], 'lieu qui amène', 'lieux qui amènent')} des clients à moins de 300 m ({complements}).",
            "pole":f"{_accord(valeurs['pairs_300m'][i], 'établissement')} du même type à moins de 300 m : un pôle où les clients viennent déjà comparer.",
            "revenu":f"Niveau de vie moyen {_nombre(revenu or 0)} € (ville : {_nombre(etat['references']['revenu_moyen_ville'] or 0)} €)."}
        raisons = [{"genre":"plus" if composantes[c][i]>=70 else "moins" if composantes[c][i]<40 else "neutre",
                    "titre":titres[c],"texte":textes[c]} for c in sorted(etat["poids"],key=etat["poids"].get,reverse=True) if etat["poids"][c]>0]
        n_zone = int(valeurs['concurrents_zone'][i])
        concurrence = (_accord(n_zone, 'concurrent direct', 'concurrents directs') if n_zone else "Aucun concurrent direct") + f" à moins de {profil['rayon']} m"
        if proche is not None:
            concurrence += f", le plus proche à {_nombre(proche)} m"
        indice_demande = next((j+1 for j,r in enumerate(raisons) if r["titre"]==titres["demande"]),len(raisons))
        raisons.insert(indice_demande,{"genre":"plus" if valeurs["concurrents_zone"][i]<=1 else "moins" if valeurs["concurrents_zone"][i]>=3 and profil["mode"]=="proximite" else "neutre",
                                       "titre":"Peu de concurrence" if valeurs["concurrents_zone"][i]<=1 else "Concurrence directe","texte":concurrence+"."})
        if part is not None:
            reference = etat["references"]["part_segment_ville"]
            raisons.append({"genre":"plus" if part>reference else "neutre","titre":"Population ciblée",
                            "texte":f"{part:.0%} d'habitants des âges ciblés autour (ville : {reference:.0%})."})
        if etat["repli"]:
            raisons.append({"genre":"neutre","titre":"Cuisine peu renseignée","texte":"Moins de trois concurrents avec cette cuisine : tous les établissements du type sont conservés."})
        if not ville.lieux:
            raisons.append({"genre":"neutre","titre":"Source de concurrence absente","texte":"Les lieux typés sont indisponibles ; l'absence de concurrents recensés ne signifie pas une absence réelle."})
        if ville.profil is None:
            raisons.append({"genre":"neutre","titre":"Profil des habitants absent","texte":"La demande utilise la population totale ; les âges et le niveau de vie ne sont pas disponibles."})
        resultats.append(dict(x=float(x),y=float(y),lat=lat,lon=lon,note=round(float(notes[i]),1),
                              demande=float(valeurs["demande"][i]),voronoi=float(valeurs["voronoi"][i]),
                              concurrents_zone=int(valeurs["concurrents_zone"][i]),plus_proche=proche,noms_proches=noms,
                              habitants_zone=float(habitants),passage_note=round(float(composantes["passage"][i]),1),
                              actifs=int(valeurs["actifs"][i]),etudiants={"etablissements":int(valeurs["etude"][i]),"habitants_18_24":float(valeurs["jeunes"][i])},
                              complements=int(valeurs["complements"][i]),pairs_300m=int(valeurs["pairs_300m"][i]),
                              comptages=comptages,revenu_moyen=revenu,revenu_moyen_ville=etat["references"]["revenu_moyen_ville"],
                              part_segment=part,part_segment_ville=etat["references"]["part_segment_ville"],
                              raisons=raisons,local=None,adresse=None))
    return resultats


def evaluer(etat, points):
    """Comparer des adresses à la distribution des candidats de la commune."""
    points = np.round(np.asarray(points,dtype=float).reshape(-1,2),5)
    valeurs = mesurer(etat,points)
    totaux,composantes = noter(etat,valeurs,etat["valeurs"])
    sites = resultats(etat,points,valeurs,totaux,composantes)
    for site,interieur in zip(sites,etat["ville"].contient(points)):
        site["dans_commune"] = bool(interieur)
    return sites


def recommander(etat, n=5):
    """Espacer les sites après déplacement éventuel vers un local probablement libre."""
    points = etat["points"]
    locaux = etat["ville"].locaux
    positions_locaux = _positions(locaux)
    masque = etat["ville"].contient(positions_locaux)
    indices_locaux = np.flatnonzero(masque)
    sites = resultats(etat,points,etat["valeurs"],etat["totaux"],etat["composantes"])
    # Les candidats locaux sont déjà évalués : déplacer un site conserve sa note exacte.
    indices_points = {tuple(p):i for i,p in enumerate(points)}
    retenus = []
    # Des coins distincts, sans éparpiller les activités à grand rayon (vêtements, garages) loin des meilleurs quartiers.
    ecart = max(min(etat["profil"]["rayon"],1000),400)
    for i in sorted(range(len(sites)),key=lambda i:(-sites[i]["note"],-etat["totaux"][i],i)):
        site = sites[i]
        if len(indices_locaux):
            distances = np.linalg.norm(positions_locaux[indices_locaux]-points[i],axis=1)
            j = int(np.argmin(distances))
            if distances[j]<=150:
                indice_local = indices_locaux[j]
                indice = indices_points[tuple(np.round(positions_locaux[indice_local],5))]
                site = {**sites[indice],"local":dict(locaux[indice_local])}
        if all(np.hypot(site["x"]-r["x"],site["y"]-r["y"])>=ecart for r in retenus):
            retenus.append(site)
            if len(retenus)>=n:
                break
    retenus.sort(key=lambda s:-s["note"])
    return {"profil":{**{k:etat["profil"][k] for k in ("cle","libelle","rayon","mode","avertissement")},"poids":etat["poids"]},
            "sites":retenus,"concurrents":[{"nom":p.get("n") or "Sans nom","lat":p["lat"],"lon":p["lon"],"type":p["t"]} for p in etat["concurrents"]],
            "references":etat["references"]}
