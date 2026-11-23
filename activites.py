"""Catalogue français et interprétation déterministe des projets commerciaux."""

from copy import deepcopy
from difflib import get_close_matches, SequenceMatcher
import re
import unicodedata


COMPOSANTES = ("demande", "passage", "actifs", "etudiants", "complements", "pole")
CLIENTELES = {"etudiants": "Étudiants", "actifs": "Actifs", "familles": "Familles",
              "seniors": "Seniors", "touristes": "Touristes"}
GAMMES = {"": "Sans préférence", "haut": "Haut de gamme", "bas": "Petits prix"}
LIEUX = {"": "Sans préférence", "passage": "Lieu de passage", "quartier": "Quartier résidentiel"}
CATALOGUE = {}


def _ajouter(cle, libelle, famille, synonymes, concurrents, rayon=1000, beta=1.8,
             mode="proximite", poids=(.50, .30, 0, 0, .20, 0), segments=None,
             revenu=0, complements=None, avertissement=None, cuisines=False):
    """Déclarer chaque activité avec les mêmes champs publics."""
    if complements is None:
        complements = {"alimentation": ("transport", "amenity=marketplace"),
                       "restauration": ("transport", "bureau"),
                       "sante": ("amenity=pharmacy", "amenity=doctors"),
                       "beaute_services": ("transport", "shop=bakery", "shop=clothes"),
                       "commerce": ("transport", "amenity=cafe", "amenity=marketplace"),
                       "loisirs": ("transport", "bureau"),
                       "enfance": ("amenity=school", "amenity=childcare")}[famille]
    CATALOGUE[cle] = dict(cle=cle, libelle=libelle, famille=famille,
                          synonymes=[libelle, *synonymes.split("|")],
                          concurrents=concurrents.split("|"), rayon=rayon, beta=beta,
                          mode=mode, poids=dict(zip(COMPOSANTES, poids)),
                          segments=segments or {"ind": 1}, revenu=revenu,
                          complements=list(complements), avertissement=avertissement, cuisines=cuisines)


_ajouter("boulangerie", "Boulangerie", "alimentation", "boulanger|boulangerie pâtisserie|pâtisserie|pain", "shop=bakery|shop=pastry", 500, 2,
         poids=(.50,.25,.05,0,.20,0), complements=("transport", "amenity=school"))
_ajouter("superette", "Supérette / épicerie", "alimentation", "supérette|épicerie|supermarché|alimentation générale", "shop=convenience|shop=supermarket|shop=grocery|shop=general|shop=greengrocer", 500, 2,
         poids=(.55,.25,.05,0,.15,0), complements=("transport",))
for cle, libelle, synonymes, tag, rayon, revenu in (
    ("boucherie", "Boucherie", "boucher|charcuterie", "butcher", 700, 0),
    ("primeur", "Primeur", "fruit et légume|fruits et légumes", "greengrocer", 700, 0),
    ("fromagerie", "Fromagerie", "fromager|fromage", "cheese", 1000, .4),
    ("caviste", "Caviste", "cave à vin|vin", "wine", 1200, .4)):
    _ajouter(cle, libelle, "alimentation", synonymes, "shop="+tag, rayon, revenu=revenu,
             complements=("shop=bakery", "amenity=marketplace"))
_ajouter("epicerie_bio", "Épicerie bio", "alimentation", "magasin bio|épicerie biologique|alimentation bio", "shop=organic|shop=health_food", 1000, 1.6,
         poids=(.45,.30,.05,.05,.15,0), revenu=.4, complements=("shop=bakery", "amenity=marketplace"))
_ajouter("restaurant", "Restaurant", "restauration", "resto|restau|pizzeria|pizza|sushi|crêperie|brasserie|restaurant japonais", "amenity=restaurant", 1000, 1.2, "pole",
         (.15,.45,.15,.05,.05,.15), complements=("tourism=hotel", "amenity=cinema", "amenity=theatre"), cuisines=True)
_ajouter("restauration_rapide", "Restauration rapide", "restauration", "fast food|snack|kebab|burger|sandwicherie|tacos|poke", "amenity=fast_food", 800, 1.4, "pole", (.15,.45,.10,.15,.05,.10), cuisines=True)
_ajouter("cafe", "Café / salon de thé", "restauration", "café|salon de thé|coffee shop|coffee", "amenity=cafe", 600, 1.6, "pole", (.15,.40,.20,.10,.05,.10), complements=("transport",), cuisines=True)
_ajouter("bar", "Bar", "restauration", "pub|bar à bière|bar à vin", "amenity=bar|amenity=pub", 800, 1.4, "pole", (.10,.40,.10,.20,.05,.15),
         segments={"ind_18_24":2,"ind_25_39":1.5}, avertissement="Une licence adaptée à la vente d'alcool est nécessaire.")
_ajouter("glacier", "Glacier", "restauration", "glace|crème glacée", "amenity=ice_cream", 800, 1.5, "pole", (.10,.60,0,.10,.10,.10), complements=("tourism=*",))
_ajouter("pharmacie", "Pharmacie", "sante", "pharmacien|officine", "amenity=pharmacy", 700, 2,
         poids=(.45,.15,0,0,.40,0), segments={"ind":1,"ind_65p":1},
         complements=("amenity=doctors","amenity=clinic","amenity=dentist","healthcare=*"),
         avertissement="L'ouverture d'une pharmacie nécessite une autorisation de l'ARS selon la population.")
for cle, libelle, synonymes, tag in (
    ("opticien","Opticien","optique|lunette","shop=optician"),
    ("audioprothesiste","Audioprothésiste","appareil auditif|audition","shop=hearing_aids")):
    _ajouter(cle,libelle,"sante",synonymes,tag,1500,1.5,"pole",(.35,.40,0,0,.25,0),
             segments={"ind_40_64":1,"ind_65p":2}, complements=("amenity=doctors",))
for cle, libelle, synonymes, tags in (
    ("medecin","Médecin","cabinet médical|généraliste","amenity=doctors"),
    ("dentiste","Dentiste","cabinet dentaire|chirurgien dentiste","amenity=dentist"),
    ("kine","Kinésithérapeute","kiné|kinésithérapie|physiothérapeute","healthcare=physiotherapist"),
    ("infirmier","Infirmier","infirmière|cabinet infirmier","healthcare=nurse")):
    _ajouter(cle,libelle,"sante",synonymes,tags,poids=(.65,.15,0,0,.20,0),complements=("amenity=pharmacy",))
_ajouter("coiffeur","Coiffeur","beaute_services","coiffure|salon de coiffure","shop=hairdresser",600,poids=(.50,.30,.10,0,.10,0))
_ajouter("barbier","Barbier","beaute_services","barber|barber shop","shop=hairdresser",600,poids=(.50,.30,.10,0,.10,0),segments={"ind_18_24":1.5,"ind_25_39":1.5})
_ajouter("beaute","Institut de beauté / ongles","beaute_services","institut de beauté|onglerie|ongle|esthétique|salon de beauté","shop=beauty|shop=cosmetics",800,1.6,poids=(.45,.35,.10,0,.10,0),revenu=.3)
_ajouter("pressing","Pressing","beaute_services","nettoyage à sec","shop=dry_cleaning",600,2,poids=(.55,.20,.15,0,.10,0))
_ajouter("laverie","Laverie","beaute_services","blanchisserie|laverie automatique","shop=laundry",600,2,poids=(.55,.20,.15,0,.10,0),segments={"men_1ind":1.5},revenu=-.3)
_ajouter("tabac_presse","Tabac-presse","beaute_services","tabac|presse|bureau de tabac|tabac presse","shop=tobacco|shop=newsagent",500,2,poids=(.35,.45,.10,0,.10,0),avertissement="La vente de tabac relève d'une licence des douanes et de distances réglementées.")
_ajouter("fleuriste","Fleuriste","commerce","fleur|magasin de fleurs","shop=florist",1000,1.6,poids=(.40,.40,0,0,.20,0),complements=("shop=bakery","amenity=marketplace"))
for cle, libelle, synonymes, tag, revenu in (
    ("vetements","Vêtements","prêt à porter|boutique de mode|habillement","clothes",0),
    ("chaussures","Chaussures","chaussure|chausseur","shoes",0),
    ("bijouterie","Bijouterie","bijou|joaillerie|bijoutier","jewelry",.5),
    ("telephonie","Téléphonie","téléphone|mobile|boutique de téléphonie","mobile_phone",0)):
    _ajouter(cle,libelle,"commerce",synonymes,"shop="+tag,2000,1,"pole",(.10,.55,.05,.05,.05,.20),revenu=revenu)
_ajouter("librairie","Librairie / papeterie","commerce","librairie|papeterie|livre","shop=books|shop=stationery",1500,1.4,"pole",(.20,.45,.05,.15,.05,.10),complements=("etude",))
_ajouter("salle_sport","Salle de sport","loisirs","fitness|musculation|salle de gym|gymnase","leisure=fitness_centre|leisure=sports_centre",1500,1.5,poids=(.50,.15,.20,.10,.05,0),segments={"ind_18_24":1.5,"ind_25_39":1.5})
for cle, libelle, synonymes, tags, rayon in (
    ("velo","Magasin de vélos","vélo|cycle|réparation vélo","shop=bicycle",2000),
    ("bricolage","Bricolage","quincaillerie|outillage","shop=hardware|shop=doityourself",3000),
    ("animalerie","Animalerie","magasin pour animaux|accessoires animaux","shop=pet",2000),
    ("veterinaire","Vétérinaire","clinique vétérinaire|véto","amenity=veterinary",2000),
    ("garage","Garage automobile","garage|garagiste|réparation automobile","shop=car_repair",3000)):
    _ajouter(cle,libelle,"sante" if cle=="veterinaire" else "commerce",synonymes,tags,rayon,1.3,poids=(.50,.30,.05,.05,.10,0))
_ajouter("jouets","Jouets / puériculture","enfance","jouet|puériculture|magasin bébé","shop=toys|shop=baby_goods",2000,1.2,"pole",(.30,.45,0,0,.10,.15),segments={"ind_0_3":1,"ind_4_10":2})
_ajouter("creche","Crèche","enfance","micro crèche|garderie|garde d'enfants","amenity=kindergarten|amenity=childcare",1000,1.8,poids=(.65,.05,.20,0,.10,0),segments={"ind_0_3":3},complements=("bureau",))
_ajouter("auto_ecole","Auto-école","beaute_services","auto école|école de conduite|permis de conduire","amenity=driving_school",1500,1.5,poids=(.45,.25,0,.20,.10,0),segments={"ind_18_24":2},complements=("etude",))
_ajouter("agence_immobiliere","Agence immobilière","beaute_services","agence immo|immobilier","office=estate_agent",1500,1.2,"pole",(.25,.50,.05,0,.05,.15))


# Ce que chaque complément désigne, pour les explications (« 4 lieux qui amènent des clients : arrêts, écoles »).
NOMS_COMPLEMENTS = {"transport": "arrêts", "etude": "écoles et facultés", "bureau": "bureaux",
                    "amenity=school": "écoles", "amenity=doctors": "médecins", "amenity=clinic": "cliniques",
                    "amenity=dentist": "dentistes", "healthcare=*": "professionnels de santé", "amenity=pharmacy": "pharmacies",
                    "shop=bakery": "boulangeries", "amenity=marketplace": "marchés", "tourism=hotel": "hôtels",
                    "amenity=cinema": "cinémas", "amenity=theatre": "théâtres", "tourism=*": "hôtels et sites touristiques",
                    "shop=clothes": "magasins de vêtements", "amenity=cafe": "cafés", "amenity=childcare": "crèches"}


CUISINES = {
    "japonais|sushi": ["japanese","sushi"], "italien|pizzeria|pizza": ["italian","pizza"],
    "kebab": ["kebab"], "burger": ["burger"], "indien": ["indian"], "chinois": ["chinese"],
    "thaï|thailandais": ["thai"], "vietnamien": ["vietnamese"], "libanais": ["lebanese"],
    "marocain": ["moroccan"], "mexicain": ["mexican"], "crêperie|crêpe": ["crepe"],
    "végétarien|vegan|végétalien": ["vegetarian","vegan"], "poke": ["poke"], "tacos": ["tacos"],
    "asiatique": ["asian","chinese","japanese","thai","vietnamese"]}
MOTS_CLIENTELE = {"etudiants":"étudiant|universitaire", "actifs":"actif|bureau|salarié|déjeuner|midi",
                  "familles":"famille|enfant|parent", "seniors":"senior|âgé|retraité", "touristes":"touriste|touristique"}


def normaliser(texte):
    """Les pluriels simples partagent la même forme que les synonymes."""
    texte = ''.join(c for c in unicodedata.normalize("NFD", texte.casefold()) if not unicodedata.combining(c))
    mots = re.findall(r"[a-z0-9]+", texte)
    return ' '.join(m[:-1] if len(m)>3 and m.endswith(('s','x')) else m for m in mots)


def _occurrences(texte, expressions):
    return [(m.start(), m.end(), expression) for expression in expressions.split('|')
            for m in re.finditer(r'(?<!\w)'+re.escape(normaliser(expression))+r'(?!\w)', texte)]


def valider(cle, clientele=(), gamme="", lieu=""):
    """Partager les valeurs autorisées entre l'API et les recherches enregistrées."""
    if cle not in CATALOGUE:
        raise ValueError(f"Activité inconnue : {cle}")
    if len(clientele)>5 or any(c not in CLIENTELES for c in clientele):
        raise ValueError("Clientèle inconnue ou liste de plus de cinq clientèles.")
    if gamme not in GAMMES:
        raise ValueError(f"Gamme inconnue : {gamme}")
    if lieu not in LIEUX:
        raise ValueError(f"Préférence de lieu inconnue : {lieu}")


def profil(cle, clientele=(), gamme="", lieu=""):
    """Ajuster les poids déclarés, puis les ramener à une somme de un."""
    valider(cle, clientele, gamme, lieu)
    resultat = deepcopy(CATALOGUE[cle])
    poids, segments = resultat["poids"], resultat["segments"]
    for cible in dict.fromkeys(clientele):
        if cible == "etudiants":
            poids["etudiants"] += .15
            segments["ind_18_24"] = segments.get("ind_18_24",1)*2
        elif cible == "actifs":
            poids["actifs"] += .15
        elif cible == "touristes":
            poids["passage"] += .10
            if "tourism=*" not in resultat["complements"]:
                resultat["complements"].append("tourism=*")
        else:
            for colonne in (("ind_65p",) if cible=="seniors" else ("ind_0_3","ind_4_10","ind_25_39")):
                segments[colonne] = segments.get(colonne,1)*(2 if cible=="seniors" else 1.5)
    resultat["revenu"] = max(-1,min(1,resultat["revenu"] + (.4 if gamme=="haut" else -.4 if gamme=="bas" else 0)))
    if lieu:
        poids["passage" if lieu=="passage" else "demande"] += .10
    total = sum(poids.values())
    resultat["poids"] = {k:v/total for k,v in poids.items()}
    return resultat


def analyser(texte: str) -> dict:
    """Expliquer la reconnaissance par synonymes, avec correction limitée aux mots isolés."""
    normal = normaliser(texte)
    mots_bruts = []
    position = 0
    for mot in re.finditer(r"[^\W_]+", texte):
        forme = normaliser(mot[0])
        if forme:
            mots_bruts.append((position, position+len(forme), mot.start(), mot.end()))
            position += len(forme)+1

    def passage_brut(debut, fin):
        mots = [m for m in mots_bruts if m[0]<fin and m[1]>debut]
        return (mots[0][2], mots[-1][3]) if mots else (0, 0)
    trouves = []
    for cle, entree in CATALOGUE.items():
        for synonyme in entree["synonymes"]:
            for debut, fin, mot in _occurrences(normal, synonyme):
                trouves.append((debut,fin,cle,mot))
    if not trouves:
        vocabulaire = {normaliser(s):cle for cle,e in CATALOGUE.items() for s in e["synonymes"] if ' ' not in normaliser(s)}
        for m in re.finditer(r'\w+',normal):
            if len(m[0])>=5:
                proche = get_close_matches(m[0],vocabulaire,n=1,cutoff=.85)
                if proche:
                    trouves.append((m.start(),m.end(),vocabulaire[proche[0]],m[0]))
    retenus = []
    for entree in sorted(trouves,key=lambda t: (-(t[1]-t[0]),t[0])):
        if not any(entree[0]<r[1] and entree[1]>r[0] for r in retenus):
            retenus.append(entree)
    retenus.sort()
    cles = list(dict.fromkeys(t[2] for t in retenus))
    cle = max(retenus,key=lambda t:t[1]-t[0])[2] if retenus else None
    indices = [(t[0], t[3]) for t in retenus]
    plats = []
    for mots, valeurs in CUISINES.items():
        occurrences = _occurrences(normal,mots)
        if occurrences:
            plats.extend(valeurs)
            indices.extend((d,m) for d,_,m in occurrences)
    if cle is None and plats:
        cle = "restaurant"
    livraison = _occurrences(normal,"à emporter|livraison|take away")
    if cle in ("restaurant","restauration_rapide") and livraison:
        cle = "restauration_rapide"
        indices.extend((d,m) for d,_,m in livraison)
    clientele = []
    for cible,mots in MOTS_CLIENTELE.items():
        occurrences = _occurrences(normal,mots)
        if occurrences:
            clientele.append(cible)
            indices.extend((d,m) for d,_,m in occurrences)
    gamme, lieu = "", ""
    for valeur,mots in (("haut","haut de gamme|premium|luxe|gastronomique|chic"),
                        ("bas","pas cher|petit prix|discount|abordable|low cost|prix étudiant|tarif étudiant|prix pour étudiant")):
        occurrences = _occurrences(normal,mots)
        if occurrences:
            gamme=valeur
            indices.extend((d,m) for d,_,m in occurrences)
    for valeur,mots in (("passage","centre ville|rue commerçante|passage"),("quartier","quartier|proximité|résidentiel")):
        occurrences = _occurrences(normal,mots)
        if occurrences:
            lieu=valeur
            indices.extend((d,m) for d,_,m in occurrences)
    ville = None
    zones = [passage_brut(d,f) for d,f,_,_ in retenus]
    for m in re.finditer(r"(?=\b(?:à|a|sur|dans)\s+([\wÀ-ÿ'’-]+(?:[ -][\wÀ-ÿ'’-]+)*))",texte,re.I):
        if any(d<=m.start()<f for d,f in zones):
            continue
        brut = re.split(r"\s+(?:pour|avec|près|proche|en|dans|à|qui)\b",m[1],flags=re.I)[0].strip()
        if normaliser(brut).split()[0] not in ("emporter","ouvrir","un","une","le","la","de","du","proximite","domicile","place","petit","prix","bas"):
            ville=brut
    entree = CATALOGUE.get(cle,{})
    alternatives = []
    if cle is None or len(cles)>1:
        autres = [c for c in cles if c!=cle]
        autres += sorted((c for c in CATALOGUE if c!=cle and c not in autres),
                         key=lambda c:max(SequenceMatcher(None,normal,normaliser(s)).ratio() for s in CATALOGUE[c]["synonymes"]),reverse=True)
        alternatives = [{"cle":c,"libelle":CATALOGUE[c]["libelle"]} for c in autres[:4]]
    resume = entree.get("libelle","Activité à préciser")
    if clientele:
        resume += " · clientèle " + ', '.join(CLIENTELES[c].lower() for c in clientele)
    elif lieu=="quartier" or cle and entree["mode"]=="proximite":
        resume += " · clientèle de quartier"
    if gamme:
        resume += " · " + GAMMES[gamme].lower()
    return {"activite":cle,"libelle":entree.get("libelle"),"famille":entree.get("famille"),
            "cuisine":list(dict.fromkeys(plats)) if entree.get("cuisines") else [],
            "clientele":clientele,"gamme":gamme,"lieu":lieu,"ville":ville,
            "reconnu":list(dict.fromkeys(texte[d:f] for d,f in
                                         (passage_brut(p,p+len(normaliser(m))) for p,m in sorted(indices)))),"alternatives":alternatives,
            "resume":resume,"avertissement":entree.get("avertissement")}
