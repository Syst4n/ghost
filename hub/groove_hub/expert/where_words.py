"""The sentences of the "Where to buy" block in the language of the answer (KHA-134); English when the language isn't here."""
from __future__ import annotations

import re

COMMON = {
    "en": "the and is for with you this that from are it not",
    "lt": "ir yra su kad tai nuo bet kaip arba jei iš ne",
    "de": "der die das und ist mit für nicht ein von auf wenn",
    "fr": "le les est avec pour vous une des dans pas et du",
    "es": "el los es con para una que por las no y del",
}
_KEYS = ("title", "newer", "pick", "other", "none", "late", "unopened", "sold", "no_more", "listed", "in", "order", "in_size", "some", "lead", "days", "workdays", "like", "see_stock", "see_price", "see_all", "ship", "total", "free",
         "see_ship", "pickup", "abroad", "over", "within", "within_pickup", "before", "cheapest", "note", "names", "member", "code", "calls", "missing", "end_sold", "end_over", "end_none", "can")
_SAID = {
    "en": ("Where to buy", "looked up in shops on {0}; where the text above has another price or stock, this is the newer one", "Pick", "Alternative", "no shop with it found", "not looked up in time",
           "the page linked above couldn't be opened", "sold out at {0}", "no other shop with it found", "listed at {0} on {1}", "in stock", "can be ordered", "{0} available", "some sizes or versions are sold out, check yours", "delivery in {0}", "{0} days", "{0} working days", "only the \"{0}\" at {1}, which is a different version",
           "check the stock at the shop", "check the price at the shop", "check price and stock at the shop", "delivery from {0}", "total {0}", "free delivery", "check the delivery cost at the shop", "or free pickup",
           "delivers to your country", "over the {0} budget", "within {0}", "within {0} only with pickup", "within {0} before delivery", "cheapest I found in {0} shops", "Note", "the text above names {0}",
           "{0} is only for the shop's club members", "the shop also names {0}, which may need a discount code", "the shop calls it \"{0}\"", "the shop's page doesn't name {0}, so check that before paying",
           "The pick is sold out in every shop I found.", "The pick is over the budget in every shop I found.", "I found no shop with the pick.", "Of the alternatives, the {0} can be bought now."),
    "lt": ("Kur pirkti", "parduotuvėse tikrinta {0}; jei tekste aukščiau nurodyta kita kaina ar likutis, naujesnė informacija yra čia", "Pasirinkimas", "Alternatyva", "parduotuvės, kuri ją turėtų, nerasta", "nespėta patikrinti",
           "aukščiau nurodyto puslapio atidaryti nepavyko", "išparduota: {0}", "kitos parduotuvės nerasta", "{1} nurodyta kaina {0}", "yra sandėlyje", "galima užsisakyti", "{0} yra", "dalis dydžių ar variantų išparduota, patikrinkite savo", "pristatymas per {0}", "{0} d.", "{0} d. d.", "rasta tik „{0}“ ({1}), tai kita versija",
           "likutį pasitikrinkite parduotuvėje", "kainą pasitikrinkite parduotuvėje", "kainą ir likutį pasitikrinkite parduotuvėje", "pristatymas nuo {0}", "iš viso {0}", "nemokamas pristatymas", "pristatymo kainą pasitikrinkite parduotuvėje", "arba nemokamas atsiėmimas",
           "pristato į jūsų šalį", "viršija {0} biudžetą", "telpa į {0}", "telpa į {0} tik atsiimant pačiam", "telpa į {0} be pristatymo", "pigiausia iš {0} mano rastų parduotuvių", "Pastaba", "tekste aukščiau nurodyta {0}",
           "{0} kaina galioja tik parduotuvės klubo nariams", "parduotuvė nurodo ir {0} kainą, kuriai gali reikėti nuolaidos kodo", "parduotuvėje vadinasi „{0}“", "parduotuvės puslapyje nėra: {0}, pasitikrinkite prieš mokėdami",
           "Pasirinkta prekė išparduota visose mano rastose parduotuvėse.", "Pasirinkta prekė viršija biudžetą visose mano rastose parduotuvėse.", "Parduotuvės su pasirinkta preke neradau.", "Iš alternatyvų dabar galima nusipirkti {0}."),
    "de": ("Wo kaufen", "in Shops nachgesehen am {0}; nennt der Text oben einen anderen Preis oder Bestand, gilt diese neuere Angabe", "Empfehlung", "Alternative", "keinen Shop damit gefunden", "nicht rechtzeitig nachgesehen",
           "die oben verlinkte Seite ließ sich nicht öffnen", "ausverkauft bei {0}", "keinen anderen Shop damit gefunden", "für {0} auf {1} gelistet", "auf Lager", "bestellbar", "{0} verfügbar", "einige Größen oder Varianten sind ausverkauft, bitte die eigene prüfen", "Lieferung in {0}", "{0} Tagen", "{0} Werktagen", "nur „{0}“ bei {1}, das ist eine andere Version",
           "Bestand bitte im Shop prüfen", "Preis bitte im Shop prüfen", "Preis und Bestand bitte im Shop prüfen", "Lieferung ab {0}", "zusammen {0}", "kostenlose Lieferung", "Lieferkosten bitte im Shop prüfen", "oder kostenlose Abholung",
           "liefert in Ihr Land", "über dem Budget von {0}", "innerhalb von {0}", "innerhalb von {0} nur bei Abholung", "innerhalb von {0} ohne Lieferung", "das Günstigste, das ich in {0} Shops gefunden habe", "Hinweis", "der Text oben nennt {0}",
           "{0} gilt nur für Clubmitglieder des Shops", "der Shop nennt auch {0}, dafür ist eventuell ein Rabattcode nötig", "im Shop heißt es „{0}“", "auf der Shopseite fehlt: {0}, bitte vor dem Bezahlen prüfen",
           "Die Empfehlung ist in allen gefundenen Shops ausverkauft.", "Die Empfehlung liegt in allen gefundenen Shops über dem Budget.", "Ich habe keinen Shop mit der Empfehlung gefunden.", "Von den Alternativen ist jetzt erhältlich: {0}."),
    "fr": ("Où acheter", "vérifié dans les boutiques le {0} ; si le texte ci-dessus donne un autre prix ou stock, cette information est plus récente", "Choix", "Alternative", "aucune boutique trouvée", "pas vérifié à temps",
           "la page liée ci-dessus n'a pas pu être ouverte", "épuisé chez {0}", "aucune autre boutique trouvée", "affiché à {0} sur {1}", "en stock", "peut être commandé", "{0} disponible", "certaines tailles ou versions sont épuisées, vérifiez la vôtre", "livraison en {0}", "{0} jours", "{0} jours ouvrés", "seulement « {0} » chez {1}, une autre version",
           "stock à vérifier en boutique", "prix à vérifier en boutique", "prix et stock à vérifier en boutique", "livraison à partir de {0}", "total {0}", "livraison gratuite", "frais de livraison à vérifier en boutique", "ou retrait gratuit",
           "livre dans votre pays", "au-dessus du budget de {0}", "dans le budget de {0}", "dans le budget de {0} seulement avec retrait", "dans le budget de {0} hors livraison", "le moins cher que j'ai trouvé dans {0} boutiques", "Remarque", "le texte ci-dessus indique {0}",
           "{0} est réservé aux membres du club de la boutique", "la boutique indique aussi {0}, peut-être avec un code de réduction", "la boutique l'appelle « {0} »", "la page de la boutique ne mentionne pas {0}, à vérifier avant de payer",
           "Le choix est épuisé dans toutes les boutiques trouvées.", "Le choix dépasse le budget dans toutes les boutiques trouvées.", "Je n'ai trouvé aucune boutique avec ce choix.", "Parmi les alternatives, on peut acheter maintenant : {0}."),
    "es": ("Dónde comprar", "consultado en tiendas el {0}; si el texto de arriba da otro precio o disponibilidad, este dato es más reciente", "Elección", "Alternativa", "no encontré ninguna tienda", "no se pudo consultar a tiempo",
           "no se pudo abrir la página enlazada arriba", "agotado en {0}", "no encontré otra tienda", "anunciado a {0} en {1}", "en stock", "se puede pedir", "{0} disponible", "algunas tallas o versiones están agotadas, comprueba la tuya", "entrega en {0}", "{0} días", "{0} días laborables", "solo «{0}» en {1}, que es otra versión",
           "comprueba la disponibilidad en la tienda", "comprueba el precio en la tienda", "comprueba el precio y la disponibilidad en la tienda", "envío desde {0}", "total {0}", "envío gratis", "comprueba el coste de envío en la tienda", "o recogida gratis",
           "envía a tu país", "por encima del presupuesto de {0}", "dentro de {0}", "dentro de {0} solo con recogida", "dentro de {0} sin el envío", "lo más barato que encontré en {0} tiendas", "Nota", "el texto de arriba indica {0}",
           "{0} es solo para socios del club de la tienda", "la tienda también indica {0}, quizá con un código de descuento", "la tienda lo llama «{0}»", "la página de la tienda no menciona {0}, compruébalo antes de pagar",
           "La elección está agotada en todas las tiendas que encontré.", "La elección supera el presupuesto en todas las tiendas que encontré.", "No encontré ninguna tienda con la elección.", "De las alternativas, ahora se puede comprar: {0}."),
}
WORDS = {code: dict(zip(_KEYS, said, strict=True)) for code, said in _SAID.items()}


def language(text: str) -> str:
    """The language a text is written in, by its most common small words."""
    words = re.findall(r"[^\W\d_]+", re.sub(r"\(https?://[^)]*\)", " ", text).lower())
    score = {code: sum(words.count(w) for w in common.split()) for code, common in COMMON.items()}
    best = max(score, key=score.get)
    return best if score[best] >= 2 and score[best] >= 0.04 * len(words) else "en"
