"""Is this a plain price, opening hours, the weather or another simple fact that changes (KHA-150)? Those get the quick route: one search and one live page check,
by whichever bot was asked. Pure text rules, no model.

24 Dec 2026: "billigast yoghurt på willys" went Chef -> Buyer -> expert_research -> Buyer again and took 3 min 39 s; ChatGPT
took 8 s. Advice, health, money, safety and real purchases never match: they keep the careful way.
"""
from __future__ import annotations

import re

from . import weather

MAX_WORDS = 25
_W = r"(?<!\w)(?:{})(?!\w)"

CHEAPEST = re.compile(_W.format(r"cheapest|lowest price|least expensive|billigaste?|l[äa]gsta? pris(?:et)?|g[üu]nstigste[rns]?|billigste[rns]?|"
                                r"pigiausi\w*|pigiausias|moins chers?|m[áa]s barat\w+"), re.I)
# "at Willys", "på ICA", "in Lidl": a named place makes it a look-up; "cheapest good laptop" is still a choice.
PLACE = re.compile(r"(?<!\w)(?:at|in|on|from|p[åa]|i|hos|fr[åa]n|bei|im|chez|en|parduotuv\w+)\s+(?!(?:the )?(?:world|general|total|stock|my|a|an|en|ett|min|mitt)\b)[^\W\d_]{2,}", re.I)
PRICE = re.compile(
    r"(?<!\w)(?:how much (?:is|are|does|do|for)|what(?:'s| is| are| does| do)?\s.{0,60}?\bcosts?|what(?:'s| is) the (?:current )?price|(?:current |today's )?price (?:of|for)|"
    r"(?:vad|hur mycket) (?:kostar|är priset)|pris(?:et)? p[åa]|was kostet|wie viel kostet|kiek kainuoja|combien co[ûu]te(?:nt)?|cu[áa]nto cuesta[n]?)(?!\w)", re.I)
HOURS = re.compile(r"(?<!\w)(?:opening (?:hours|times)|what time does .{2,50} (?:open|close)|when does .{2,50} (?:open|close)|is .{2,50} open (?:now|today|tomorrow|on \w+)|"
                   r"[öo]ppettider\w*|n[äa]r (?:[öo]ppnar|st[äa]nger)|[öo]ffnungszeiten|darbo laikas)(?!\w)", re.I)
# Anything that asks for judgement, a record of his own, or a job done.
JUDGE = re.compile(_W.format(r"best|b[äa]sta?|good|better|recommend\w*|rekommendera\w*|should|b[öo]r jag|worth|versus|vs|which|vilken|review\w*|quality|"
                             r"healthy|healthiest|nyttig\w*|plan|recipe|recept|remind\w*|p[åa]minn\w*|save|log|write|draft|i (?:paid|spent|bought)|did i|my (?:order|cart|basket|budget)"), re.I)
BIG = re.compile(_W.format(r"flights?|flyg|hotels?|hotell|tickets?|biljett\w*|trip|resa|insurance|loan|mortgage|rent|apartment|l[äa]genhet\w*|surgery|treatment|implant\w*"), re.I)


# Facts that change, so they are looked up and never answered from memory. What stays the same (capitals, history) the bot simply knows.
FACT = re.compile(
    r"(?<!\w)(?:(?:latest|newest|recent|today's|breaking) (?:news|headlines)|news (?:about|on|from|today)|(?:what's|what is) (?:the news|new with|happening (?:with|in|at))|what happened (?:with|to|in|at)|"
    r"senaste nytt|nyheter(?:na)?(?: om| från| idag)?|"
    r"who won|who(?:'s| is) (?:winning|leading|playing)|(?:final |the )?score (?:of|in|for|between)|(?:what was|what's|what is) the (?:final )?(?:score|result)|results? (?:of|from)|vem vann|"
    r"(?:when|what time|where) (?:do|does|is|are|did) .{2,60}? (?:play(?:ing)?|kick off|fight(?:ing)?|race|released?|come out|coming out|launch\w*|airs?|premiere\w*|next (?:match|game|race|fight|episode|concert))|"
    r"when(?:'s| is) the (?:next|new|first|last) .{2,60}|n[äa]r (?:spelar|sl[äa]pps|b[öo]rjar) .{2,60}|"
    r"who(?:'s| is) the (?:current|new|present) .{2,40}|(?:what's|what is) the (?:current|latest|newest) (?:version|record|population|exchange rate|rate) .{2,40}|is .{2,40} (?:out|released|cancelled|sold out) yet)(?!\w)", re.I)
# His own things, and answers that take working out.
MINE = re.compile(r"(?<!\w)(?:my|our|mine|me|min|mitt|mina|why|how (?:do|can|should)|explain|bus|train|flight|t[åa]g|lecture|exam|class|assignment|homework|deadline|he|she|they|it|that|this one)(?!\w)", re.I)


def is_fact(text: str) -> bool:
    """True for news, results, dates and other plain facts that change."""
    said = " ".join(str(text or "").replace("’", "'").split())
    return bool(said) and len(said.split()) <= MAX_WORDS and bool(FACT.search(said)) and not (JUDGE.search(said) or BIG.search(said) or MINE.search(said))


def is_lookup(text: str) -> bool:
    """True when one search and a look at the page answers it."""
    said = " ".join(str(text or "").replace("’", "'").split())
    if weather.asked(said):
        return True
    if not said or len(said.split()) > MAX_WORDS or JUDGE.search(said) or BIG.search(said):
        return False
    return bool(PRICE.search(said) or HOURS.search(said) or (CHEAPEST.search(said) and PLACE.search(said)) or is_fact(said))
