"""Does this message ask to buy something? (KHA-133, Owner 20 Dec 2026: "buy me konjac noodles" went to Chef.)

Topic picking compares meaning, so a food purchase looks like Chef's job and a gym purchase like Coach's. A request to
buy is the Buyer's whatever the thing is, so it is recognised by its words before any topic is picked. It must be a
request: "what should I buy for this recipe", "in what order should I study" and "remind me to buy milk" are not.
Pure text rules, no network. Languages not listed here still go through topic picking.
"""
from __future__ import annotations

import re

URL = re.compile(r"https?://\S+", re.I)

# What can stand between the start of a sentence and the buying word.
_LEAD = (r"(?:^|[.!?;:,\n]\s*|\b(?:and|then|also|so|ok|okay|hey|hi|yo|please|pls|plz|just|now|go|sauron|"
         r"(?:can|could|would|will) (?:you|u)|i(?:'d| would) (?:like|love)(?: you)? to|i (?:want|need|wanna|have)(?: you)?(?: to)?|"
         r"i wanna|you to|let's|lets|help me(?: to)?|go ahead and|find(?: me)? .{2,60}? and)\s+)")
_OPEN = r"(?:please |just |also |kindly |quickly |go |now |actually |go and )*"
_INFO = (r"lectures?|slides?|notes?|recipes?|lists?|files?|pdfs?|papers?|stud(?:y|ies)|videos?|scripts?|captions?|plans?|"
         r"ideas?|questions?|flashcards?|answers?|weather|news|links?|reminders?|schedules?|summar\w+|info\w*|articles?|"
         r"photos?|pictures?|images?|hashtags?|workouts?|sessions?|exercises?|explanations?|overviews?|data|facts?|"
         r"results?|reports?|drafts?|emails?|messages?|details|examples?|quiz\w*|topics?|calendar|evidence|playlists?|songs?")
_NOT_GOODS = r"(?:stocks?|shares|crypto\w*|bitcoin|btc|eth|etfs?|bonds?|in to|into|time)\b"
_SORTING = (r"(?:(?:my|the|these|those|them|all|it)\s+)*(?:(?:notes|topics|subjects|tasks|priorities|lists?|flashcards|exams?|lectures|"
            r"steps|chapters|exercises|files)\b|.*\bby (?:difficulty|date|priority|importance|name|size|deadline|week|topic)\b|"
            r"(?:of|by|in which|in what)\b)")

ENGLISH = (
    re.compile(rf"{_LEAD}{_OPEN}(?:re-?)?(?:buy|purchase)\b(?!-)(?!\s+(?:\w+ ){{0,3}}?{_NOT_GOODS})", re.I),
    re.compile(rf"{_LEAD}{_OPEN}(?:re-?)?order\b(?!\s+{_SORTING})(?=\s+\S)", re.I),
    re.compile(rf"{_LEAD}{_OPEN}(?:place|make|put in) (?:an|the|my|another) order\b", re.I),
    re.compile(r"\b(?:get|have|want|need)\b.{2,80}\b(?:delivered|shipped)\b(?! (?:a|the) (?:speech|talk|lecture))", re.I),
    re.compile(r"\b(?:add|put)\b.{2,80}\b(?:to|in|into) (?:my |the |a )?(?:cart|basket|shopping bag)\b", re.I),
    re.compile(rf"{_LEAD}{_OPEN}check ?out (?:my|the) (?:cart|basket|order)\b", re.I),
    # "get me some protein bars", never "get me the history lecture" or "get me up to speed"
    re.compile(rf"^\W*(?:(?:can|could|would) you |hey |please |sauron,? )*(?:get|grab) me (?!(?:up|out|back|ready|started|"
               rf"through|to|going|there|in|into|on|off|over)\b)(?!.*\b(?:{_INFO})\b)", re.I),
)

# Orders in other languages. Imperatives count anywhere; words that are also nouns only at the start.
_WORD = r"(?<!\w)(?:{})(?!\w)"
IMPERATIVE = re.compile(_WORD.format("|".join((
    r"köp|beställ", r"k[øj]{1,2}[øo]?p|bestill?", r"nupirk(?:ite|k)?|pirk(?:ite)?|užsakyk(?:ite)?|užsisakyk|uzsakyk",
    r"kaufe?|bestelle?|besorge?", r"ach[eè]te(?:z|-moi|-le)?|commande[- ]moi", r"c[oó]mpra(?:me|lo|la|mi|melo)|p[ií]deme",
    r"ordinami|acquista", r"encomend[ae]|compre", r"koop", r"kup(?:ić)?|zam[oó]w", r"osta|tilaa|telli", r"nop[eē]rc|pas[uū]ti",
    r"sat[ıi]n al\w*|sipari[sş] (?:ver|et)\w*", r"купи(?:те)?|закажи(?:те)?|замов(?:те)?",
    r"[اإ]?شتر(?:ي|ِ)?(?: ?لي)?|ا?طلب ?لي|جيب ?لي|eshtr?ili|ishtarili|jibli"))), re.I)
AT_START = re.compile(r"^\W*(?:por favor|per favore|s'il (?:te|vous) pla[iî]t|please)?\W*(?:compra|commande|ordina|ordena|pide|اطلب|handla)\s+\S", re.I)
# Infinitives need a "can you / I want to" in the sentence and no question word in front ("vad ska jag köpa").
WANT = re.compile(r"(?<!\w)(?:kan du|jag vill|vill du|skulle du|kannst du|k[öo]nnen sie|ich (?:m[öo]chte|will)|gali|galite|noriu|"
                  r"peux-tu|tu peux|pouvez-vous|je (?:veux|voudrais)|puedes|quiero|puoi|voglio|podes|pode|quero|kun je|ik wil|"
                  r"mo[zż]esz|chc[eę]|можешь|хочу|можеш|ممكن|بدي|اريد|أريد)(?!\w)", re.I)
INFINITIVE = re.compile(r"(?<!\w)(?:k[öo]pa|best[äa]lla|kaufen|bestellen|(?:nu)?pirkti|užsakyti|acheter|commander|comprar(?:me)?|pedir(?:me)?|"
                        r"comprar?mi|ordinar(?:e|mi)|comprare|encomendar|kopen|kupi[ćc]|zam[oó]wi[ćc]|купить|заказать|купити|замовити|"
                        r"[اأت]?شتري|شراء)(?!\w)", re.I)
ASKING = re.compile(r"^\W*(?:vad|vilken|vilka|var|was|welche\w*|wo|wie|ką|kur|kiek|koki\w*|que\b(?! me)|quel\w*|où|combien|qué|cuál|dónde|cosa|"
                    r"dove|quale|wat|waar|co|gdzie|что|где|какой|какие|сколько|ماذا|وين|شو|اين|أين)(?!\w)", re.I)
CJK = re.compile(r"(?:帮我|幫我|给我|給我|请|請|^)\s*(?:再)?(?:买|買|购买|購買|订购|訂購|下单)|買って|購入して|注文して|사\s?줘|주문해|구매해|खरीद(?:ो|\s?दो)|ऑर्डर कर")

# The message is about buying but asks for something else: a reminder, a calendar block, a text, a translation.
OTHER_JOB = re.compile(
    r"\b(?:remind(?:er)?s?|calendar|to-?do|shopping list|grocery list|translate|how (?:do|would|can) (?:you|i) say|"
    r"påminn|priminkit?e?|erinner\w*|rappelle\w*|recu[eé]rda\w*|напомни\w*)\b|ذكرني"
    r"|^\W*(?:please |can you |could you )*(?:write|draft|rewrite|give me|make me|suggest|block|schedule|explain|teach|log|save|research|quiz|test)\b"
    r"(?!.*\b(?:and|then) (?:please )?(?:buy|order|purchase)\b)",
    re.I)
NEGATED = re.compile(r"\b(?:do not|don't|dont|never|stop|without|not)\s+(?:\w+\s+)?(?:buy|order|purchas)\w*\b", re.I)
# "buy it", "order the second one": only the bot that was just talked to knows what "it" is.
POINTING = re.compile(r"^\W*(?:(?:ok|okay|yes|yeah|please|can you|could you|just|and|then|now|go ahead and)[\s,]+)*"
                      r"(?:buy|order|purchase|get|köp|kaufe?|nupirk)\s+(?:me\s+)?(?:it|this|that|them|these|those|one|both|den|det|"
                      r"(?:this|that|the)(?:\s+\w+)?\s+ones?)(?:\s+(?:for me|please|now|then))*\W*$", re.I)


def wants_to_buy(text: str) -> bool:
    """True when the message asks for a purchase to be made (or put in a cart), in any of the languages above."""
    said = " ".join(str(text or "").replace("’", "'").split())
    if not said or OTHER_JOB.search(said) or NEGATED.search(said):
        return False
    if any(p.search(said) for p in ENGLISH) or CJK.search(said):
        return True
    if ASKING.search(said):
        return False
    return bool(IMPERATIVE.search(said) or AT_START.search(said) or (WANT.search(said) and INFINITIVE.search(said)))


def points_back(text: str) -> bool:
    """ "buy it" with no link: the thing is in the chat it was said in, so that bot hands it over with the details."""
    return bool(POINTING.search(str(text or ""))) and not URL.search(str(text or ""))


# Paying for something already owed: "pay my phone bill", "top up my phone with 10 euros" (KHA-145). Only a request to do it:
# "remind me to pay rent", "how much do I pay" and "pay attention" are not.
PAY = re.compile(rf"{_LEAD}{_OPEN}(?:pay(?! (?:attention|respect|back attention))|top ?up|settle|(?:send|transfer|wire) .{{0,20}}?(?:money|\$|£|€|\d+ ?(?:euros?|dollars?|pounds?|eur|usd|gbp|kr)))\b"
                 r"(?!\s+more attention)(?=\s+\S)", re.I)


# The same in other words: "add 15 dollars of credit to my account", "refill my travel card with 300 kr", "renew my cloud plan".
# Not "renew my passport", "add 20 euros to my budget" or "add credit to the photo".
_SUM = r"(?:[$€£]\s?\d[\d.,]*|\d[\d.,]*\s?(?:[$€£]|(?:kr|sek|dkk|nok|eur|euros?|usd|dollars?|gbp|pounds?|bucks)\b))"
ADD_CREDIT = re.compile(rf"{_LEAD}{_OPEN}(?:(?:add|put)\b(?=.*\b(?:credits?(?! card)|balance|prepaid|wallet)\b)|(?:load|refill|recharge|reload)\b(?=.*\b(?:credits?|balance|prepaid|wallet|account|card)\b))(?=.*{_SUM})"
                        r"(?!.*\b(?:budget|log|spreadsheet|list|notes?|savings?)\b)", re.I)
RENEW = re.compile(rf"{_LEAD}{_OPEN}(?:renew|extend)\s+(?:my|the|our)\s+(?!.*\b(?:training|workout|study|revision|meal|content|lesson)\b).{{0,40}}?\b(?:plan|subscription|membership|premium|domain|licen[cs]e key)\b(?!\s+of)", re.I)


def wants_to_pay(text: str) -> bool:
    """True when the message asks for a payment to be made now."""
    said = " ".join(str(text or "").replace("’", "'").split())
    if not said or OTHER_JOB.search(said) or re.search(r"\b(?:do not|don't|dont|never)\s+pay\b|\bpay\b.{0,20}\battention\b|\bsettle\b.{0,20}\b(?:argument|debate|discussion|bet|question|in|down)\b", said, re.I):
        return False
    return any(p.search(said) for p in (PAY, ADD_CREDIT, RENEW)) and not re.match(r"^\W*(?:how|what|when|where|why|who|which|should|do|does|did|is|are)\b", said, re.I)
