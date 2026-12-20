"""How deep a message goes (KHA-134, agreed with khalil 20 Dec 2026). Pure text rules, no model.

quick    he said so
deep     he said so: more pages, full length
expert   "what's best / recommend / should I", and always for health, medicine, money, safety and anything to buy
""       the bot decides (plain facts stay quick)
"""
from __future__ import annotations

import re
from typing import NamedTuple

from .. import buy_intent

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
CHOSEN = re.compile(r"https?://|\b(?:re-?order|again|last time|same (?:one|as)|usual|(?:my|the) (?:cart|basket)|i (?:picked|chose|sent|bought)|"
                    r"this|these|that one|here's the link)\b", re.I)
SCHOOL = ("librarian", "study-planner", "recall")  # they answer from his lectures, exams and timetable


# Who knows the goods (KHA-134): this bot picks, the Buyer pays. Anything else the Buyer researches himself.
KIT = re.compile(r"\b(?:creatine|whey|protein (?:powder|shake|isolate)|supplements?|vitamins?|magnesium|omega|electrolytes?|pre[- ]?workout|boxing|gloves|"
                 r"hand ?wraps?|mouth ?guards?|shin guards?|rash ?guards?|jiu[- ]?jitsu|bjj|gi\b|mma|gym|dumb ?bells?|barbells?|kettlebells?|"
                 r"resistance bands?|foam roller|weight(?:lifting)? belt|lifting (?:belt|straps|shoes)|running (?:shoes|watch|vest)|runners|knee sleeves?|"
                 r"yoga mat|pull[- ]?up bar|heart rate)\b", re.I)
KITCHEN = re.compile(r"\b(?:food|grocer(?:y|ies)|ingredients?|noodles?|konjac|rice|pasta|meat|chicken|beef|fish|salmon|eggs?|milk|cheese|yog(?:h)?urt|"
                     r"fruit|vegetables?|veg|snacks?|protein bars?|oats|bread|coffee|tea|spices?|sauces?|olive oil|honey|nuts|"
                     r"air ?fryer|blender|rice cooker|(?:frying |sauce)?pan|pots?|kitchen|chef(?:'s)? knife|lunch ?box(?:es)?|meal prep)\b", re.I)


def area(text: str) -> str:
    """The bot that knows this kind of goods: coach, chef or "" (the Buyer)."""
    said = str(text or "")
    return "coach" if KIT.search(said) else "chef" if KITCHEN.search(said) else ""


class Depth(NamedTuple):
    level: str            # quick | deep | expert | ""
    why: str
    fixed: bool = False   # health, medicine, money, safety, buying: always the full research
    buying: bool = False  # he asks for a purchase to be made, not only for advice


def already_chosen(text: str) -> bool:
    """True for a purchase of one exact thing ("buy this", a link, "reorder the vitamins")."""
    return bool(CHOSEN.search(str(text or "")))


def decide(text: str, profile: str = "") -> Depth:
    said = " ".join(str(text or "").replace("’", "'").split())
    if not said or said.startswith(("/", "[")):
        return Depth("", "")
    buying = buy_intent.wants_to_buy(said)
    if GO_DEEP.search(said):
        return Depth("deep", "he asked to go deep", buying=buying)
    if GO_QUICK.search(said):
        return Depth("quick", "he asked for a quick answer", buying=buying)
    if OWN.search(said) or LECTURES.search(said):
        return Depth("", "")
    if buying:
        return Depth("", "already chosen", buying=True) if already_chosen(said) else Depth("expert", "something to buy", True, True)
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
