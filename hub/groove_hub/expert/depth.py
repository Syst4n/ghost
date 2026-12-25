"""How deep a message goes (KHA-134, agreed with Owner 20 Dec 2026). Pure text rules, no model.

quick    he said so
deep     he said so: more pages, full length
simple buy  one exact thing he named (KHA-150): the Buyer finds it with one look-up, no research
cheap buy   just the cheapest food (KHA-150): its bot finds it with one look-up, then the Buyer buys it
lookup   a plain price or opening hours (KHA-150): one search, one live page, by the bot that was asked
expert   "what's best / recommend / should I", and always for health, medicine, money, safety and anything to buy
""       the bot decides (plain facts stay quick)
"""
from __future__ import annotations

import re
from typing import NamedTuple

from .. import buy_intent
from . import lookup

GO_DEEP = re.compile(r"\b(?:go|dig|look|research|check)\s+(?:(?:really|very|way|in|this|it|that|much)\s+)*deep(?:er|ly)?\b|\bdeep (?:dive|research)\b|"
                     r"\bin[- ]depth\b|\bthorough(?:ly)?\b", re.I)
GO_QUICK = re.compile(r"^\W*quick(?:ly)?\b|\b(?:quick (?:answer|question|one|version|reply)|keep it (?:quick|short)|just quickly|short answer|"
                      r"no research)\b|[,.;]\s*quick(?:ly)?\W*$", re.I)
TOO_SHALLOW = re.compile(r"\b(?:too|bit|kinda|pretty|very) (?:shallow|basic|surface|superficial|short)\b|\bsurface[- ]level\b|\bnot (?:deep|detailed|thorough) enough\b", re.I)
TOO_LONG = re.compile(r"\b(?:too|way too|bit|so) (?:long|much(?: text| detail)?|detailed|deep|wordy)\b(?! (?:time|money|sugar|salt|to|for|weight))", re.I)

BEST = re.compile(r"\b(?:what(?:'s| is| are|s)? (?:the )?(?:\w+ ){0,3}?best|which (?:\w+ ){0,4}?(?:is|are|should|would|do you)|(?:the )?best \w+|recommend\w*|"
                  r"should i\b|is it worth|worth (?:it|buying|getting|the money)|better (?:than|for|to)|\bvs\.?\b|versus|good (?:alternative|option)s?|"
                  r"how (?:do|should|can) i choose|compare)\b", re.I)
HEALTH = re.compile(
    r"\b(?:hurts?|pain(?:ful)?|aches?|injur\w+|swollen|swelling|sore throat|fever|rash|dizzy|nausea|bleeding|infection|symptoms?|doctor|"
    r"medic(?:ine|ation|al)\w*|antibiotics?|ibuprofen|paracetamol|painkillers?|pills?|tablets?|dos(?:e|es|age)|mg|side effects?|overdose|"
    r"allerg\w+|blood pressure|cholesterol|supplements?|creatine|protein powder|vitamins?|magnesium|omega|melatonin|ashwagandha|caffeine|"
    r"pre[- ]?workout|fasting|lose weight|weight loss|cut weight|insomnia|anxiety|depress\w+|vaccin\w+|diagnos\w+|safe (?:to|for|long|dose))\b", re.I)
MONEY = re.compile(r"\b(?:invest\w*|loans?|mortgage|insurance|tax(?:es)?|savings? account|etfs?|stocks?|crypto|bitcoin|pension|credit cards?|"
                   r"bank account|scam|currency exchange|student discount|open a business|register (?:a )?(?:business|company))\b", re.I)
SAFETY = re.compile(r"\b(?:is (?:it|this|that) safe|safe to|dangerous|poison\w*|toxic|carbon monoxide|gas leak|electric shock|fire hazard|"
                    r"expired|food poisoning|legal(?:ly)?|illegal|visa rules)\b", re.I)
SHOPPING = re.compile(r"\b(?:looking for (?:a|an|some|new)|need (?:a|an|some) new|(?:cheap|good|new) \w+ (?:under|below|for) \d|"
                      r"(?:to buy|should i (?:buy|order|get (?:a|an|the|some|new))|worth (?:buying|getting|ordering))\b|under \d+ ?(?:€|eur|euros?|\$))", re.I)
# Said about himself, his log or his files: nothing to look up, whatever words are in it.
OWN = re.compile(r"^\W*(?:log(?:ged)?\b|save\b|remember\b|remind\b|note\b|add\b|put\b|move\b|reschedule\b|cancel\b|show me my\b|list my\b|quiz\b|"
                 r"test me\b|flashcards?\b|translate\b|write\b|draft\b|send\b|thanks?\b|did\b|i weigh\b|summari[sz]e (?:this|my)\b)", re.I)
# What to do today comes from his own log, recovery, fridge and timetable.
TODAY_OWN = re.compile(r"\bshould i (?:train|lift|run|rest|work out|cook|eat|make|study|revise|start with|do|wear|skip)\b.*\b(?:today|tonight|tomorrow|now|first|this (?:morning|"
                       r"evening|week|weekend))\b|\bwhat should i (?:get done|do (?:now|next|first)|focus on|work on|study)\b", re.I)
LECTURES = re.compile(r"\b(?:my|our|the) (?:\w+ )?(?:lectures?|notes|slides|materials?|textbooks?|exams?|professor)\b", re.I)


# The thing is already chosen: nothing to research, the Buyer just buys it.
CHOSEN = re.compile(r"https?://|\b(?:re-?order|again|last time|same (?:one|as)|(?:another|more|\d+)\b.{0,30} the same|usual|(?:my|the) (?:cart|basket)|i (?:picked|chose|sent|bought)|"
                    r"(?:this|these)(?! (?:is|was|are|were|week\w*|month|year|morning|afternoon|evening|time|summer|winter|christmas)\b)|that one|here's the link)\b", re.I)
SCHOOL = ("librarian", "study-planner", "recall")  # they answer from his lectures, exams and timetable


# Who knows the goods (KHA-134): this bot picks, the Buyer pays. Advisor picks everything else, so the Buyer only buys (Owner, 24 Dec 2026).
KIT = re.compile(r"\b(?:creatine|whey|baltym\w*|kreatin\w*|protein (?:powder|shake|isolate)|supplements?|vitamins?|magnesium|omega|electrolytes?|pre[- ]?workout|boxing|gloves|"
                 r"hand ?wraps?|mouth ?guards?|shin guards?|rash ?guards?|jiu[- ]?jitsu|bjj|gi\b|mma|gym|dumb ?bells?|barbells?|kettlebells?|"
                 r"resistance bands?|foam roller|weight(?:lifting)? belt|lifting (?:belt|straps|shoes)|running (?:shoes|watch|vest)|runners|knee sleeves?|"
                 r"yoga mat|pull[- ]?up bar|heart rate)\b", re.I)
KITCHEN = re.compile(r"\b(?:food|grocer(?:y|ies)|ingredients?|noodles?|konja[ck]\w*|pizzas?|sushi|rice|pasta|meat|chicken|beef|fish|salmon|eggs?|milk|cheese|yog(?:h)?urt|"
                     r"fruit|vegetables?|veg|snacks?|protein bars?|oats|bread|coffee|tea|spices?|sauces?|olive oil|honey|nuts|"
                     r"air ?fryer|blender|rice cooker|(?:frying |sauce)?pan|pots?|kitchen|chef(?:'s)? knife|lunch ?box(?:es)?|meal prep|"
                     r"mat|yoghurten|mj[öo]lk(?:en)?|havre\w*|ost(?:en)?|sm[öo]r(?:et)?|kaffe(?:t)?|br[öo]d(?:et)?|kyckling\w*|k[öo]tt\w*|fisk(?:en)?|lax(?:en)?|[äa]gg(?:en)?|"
                     r"ris(?:et)?|nudlar(?:na)?|frukt|gr[öo]nsaker|olivolja\w*|kryddor|nötter|milch|k[äa]se|joghurt|brot|h[äa]hnchen|fleisch|eier|reis|nudeln|oliven[öo]l|obst|gem[üu]se)\b", re.I)
# He wants help choosing: then the bot that knows the goods picks first.
ADVICE = re.compile(r"(?<!\w)(?:best|good|nice|great|better|right|healthy|healthiest|recommend\w*|which|what|suggest\w*|quality|suits?|b[äa]sta?|bra|goda?|godaste|b[äa]ttre|"
                    r"nyttig\w*|rekommendera\w*|vilken|vilka|beste[rnms]?|gute[rnms]?|besser\w*|empfiehl|empfehl\w*|welche[rnms]?|mejor(?:es)?|buen[oa]?s?|bon(?:ne)?s?|meilleure?s?|geriausi\w*|ger[aąo]\w*)(?!\w)", re.I)
# A name in the middle of the sentence ("1.5 kg Garant yoghurt"), not the shop after "at" and not a kind ("Greek yoghurt").
NAMED = re.compile(r"(?<=[\w,] )(?<!\bat )(?<!\bin )(?<!\bon )(?<!\bfrom )(?<!\bpå )(?<!\bfrån )(?<!\bhos )(?<!\bi )(?<!\bbei )(?<!\bto )(?<!\btill )"
                   r"(?!(?:Greek|Turkish|Swedish|Italian|Spanish|French|Japanese|Korean|Chinese|Thai|Indian|Danish|Norwegian|Basmati|Jasmine|I)\b)[A-ZÅÄÖ][\w'é]{2,}")

# "buy it then", "order the second one", never "order the best ones".
THAT = re.compile(r"(?<!\w)(?:buy|order|purchase|get|k[öo]p|best[äa]ll|kauf\w*|bestell\w*)\s+(?:me\s+|mig\s+|mir\s+)?(?:it|them|both|den|det|dem|"
                  r"the (?:first|second|third|last|other|black|white|blue|red|green|small|medium|large|bigger|smaller)(?: one)?)(?!\w)", re.I)
# A maker's name with a model number right after the buying word: "buy me a Sony WH-1000XM5", "order the iPhone 17 Pro".
MODEL = re.compile(r"(?i:\b(?:buy|order|purchase|get|k[öo]p|best[äa]ll|kaufe?|bestelle?)\s+(?:me |mig |mir )?(?:an? |the |new |en |ett |eine?n? )*)"
                   r"(?=\S*[A-Z])[^\W\d_]\S*(?:\s(?!(?i:for|from|under|below|in|size|case|cover|at|to)\b)\S+){0,2}?\s(?:[A-Z]+-?)?\d\w*")


# Nothing to compare (24 Dec 2026: "buy me a 5 dollar openrouter top up" went to Advisor): an amount of credit or a gift
# card, a subscription for a set time, and a title or event he names ("the book Atomic Habits", "2 tickets for Dune 3").
_SUM = r"(?:[$€£]\s?\d[\d.,]*|\d[\d.,]*\s?(?:[$€£]|(?:kr|sek|dkk|nok|eur|euros?|usd|dollars?|gbp|pounds?|bucks)\b))"
_CREDIT = r"\b(?:top[- ]?ups?|credits?(?! cards?)|gift ?cards?|vouchers?|prepaid)\b"
CREDIT = re.compile(rf"{_SUM}.{{0,60}}{_CREDIT}|{_CREDIT}.{{0,60}}{_SUM}", re.I)
SUBSCRIPTION = re.compile(r"\b(?:\d+|an?|one|two|three|six|twelve)[- ](?:months?|years?)\b.{0,40}\b(?:subscriptions?|memberships?|premium|plus|pro|plan|pass)\b|"
                          r"\b(?:subscriptions?|memberships?|premium|plus|pro|plan|pass)\b.{0,40}\b(?:\d+|one|two|three|six|twelve)[- ](?:months?|years?)\b|"
                          r"\b(?:\d+|an?|one|two|three|six|twelve) (?:months?|years?) of (?-i:[A-Z])", re.I)
TITLED = re.compile(r"(?i:\b(?:the|a|an|this) (?:book|novel|album|game|film|movie|e-?book|audiobook|vinyl)) (?:[\"“'])?(?!I\b)[A-Z][\w']+|"
                    r"(?i:\btickets? for) (?:the )?(?!(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|I\b)[A-Z][\w']+")


def area(text: str) -> str:
    """The bot that knows this kind of goods: coach, chef or "" (nobody's own: Advisor)."""
    said = str(text or "")
    return "coach" if KIT.search(said) else "chef" if KITCHEN.search(said) else ""


class Depth(NamedTuple):
    level: str            # quick | deep | expert | lookup | simple buy | cheap buy | ""
    why: str
    fixed: bool = False   # health, medicine, money, safety, buying: always the full research
    buying: bool = False  # he asks for a purchase to be made, not only for advice


def already_chosen(text: str) -> bool:
    """True for a purchase of one exact thing ("buy this", a link, "reorder the vitamins")."""
    return bool(CHOSEN.search(str(text or "")))


def settled(text: str) -> bool:
    """A purchase with nothing left to pick, so it goes straight to the Buyer: a link, "that one", "again", a food's brand, a model."""
    said = " ".join(str(text or "").replace("’", "'").split())
    if already_chosen(said) or buy_intent.points_back(said) or THAT.search(said):
        return True
    if ADVICE.search(said) or lookup.CHEAPEST.search(said):
        return False
    if any(rule.search(said) for rule in (CREDIT, SUBSCRIPTION, TITLED)):
        return True
    return bool(MODEL.search(said) or (area(said) == "chef" and NAMED.search(said)))


def plain_lookup(text: str) -> bool:
    """A price, opening hours, the weather or a simple fact and nothing more: any bot answers it, and it never needs the full research (KHA-150)."""
    said = " ".join(str(text or "").replace("’", "'").split())
    if any(rule.search(said) for rule in (GO_DEEP, OWN, LECTURES, HEALTH, SAFETY)) or buy_intent.wants_to_buy(said) or buy_intent.wants_to_pay(said):
        return False
    return lookup.is_lookup(said) and not (MONEY.search(said) and lookup.is_fact(said))  # news about tax or stocks: the careful way


def decide(text: str, profile: str = "") -> Depth:
    said = " ".join(str(text or "").replace("’", "'").split())
    if not said or said.startswith(("/", "[")):
        return Depth("", "")
    buying = buy_intent.wants_to_buy(said)
    if GO_DEEP.search(said):
        return Depth("deep", "he asked to go deep", buying=buying)
    if plain_lookup(said):
        return Depth("lookup", "a price, opening hours, the weather or another simple fact")
    if GO_QUICK.search(said):
        return Depth("quick", "he asked for a quick answer", buying=buying)
    if OWN.search(said) or LECTURES.search(said):
        return Depth("", "")
    if buying and already_chosen(said):
        return Depth("", "already chosen", buying=True)
    if buying and not HEALTH.search(said) and not SAFETY.search(said):
        if settled(said):
            return Depth("simple buy", "one exact thing", buying=True)
        if lookup.CHEAPEST.search(said) and area(said) == "chef" and not ADVICE.search(said):
            return Depth("cheap buy", "the cheapest one", buying=True)
    if buying:
        return Depth("expert", "something to buy", True, True)
    if profile not in SCHOOL:
        for rule, why in ((HEALTH, "health"), (MONEY, "money"), (SAFETY, "safety"), (SHOPPING, "something to buy")):
            if rule.search(said):
                return Depth("expert", why, True)
    if BEST.search(said) and not TODAY_OWN.search(said):
        return Depth("expert", "he wants the best option or a recommendation")
    return Depth("", "")


def feedback(text: str) -> str:
    """"shallow" or "long" when a short message is about the answer he just got, else ""."""
    said = str(text or "")
    if len(said.split()) > 14:
        return ""
    return "shallow" if TOO_SHALLOW.search(said) else "long" if TOO_LONG.search(said) else ""
