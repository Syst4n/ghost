"""Two kinds of request whose words point to the wrong bot (KHA-140, 24 Dec 2026). Pure text rules, no model.

Code help: "fix the bug in my python script" went to Writer, whose job says "scripts". It goes to the bot whose job is
code when there is one, else to the main bot.
A product to pick within a budget: "find me white sneakers under 500 kr" went to the main bot, whose examples have
"find flights to Rome" and "how do I clean white sneakers". It goes to the bot that knows the goods (depth.area), else
Advisor. The wording only adds to a bot's score, so what Owner taught Sauron himself can still win.
"""
from __future__ import annotations

import re

MAIN, ADVISOR = "default", "advisor"
_LANGUAGE = (r"python|java ?script|typescript|node\.?js|react (?:app|component|native)|html|css|sql|php|c\+\+|c#|golang|kotlin|bash|powershell|"
             r"regex|regular expression|json|yaml|xml|vba|api")
CODE = re.compile(
    rf"(?<!\w)(?:{_LANGUAGE}|stack ?trace|traceback|(?-i:[A-Z]\w*(?:Error|Exception))|git (?:commit|branch|merge|push|pull|repo\w*|rebase)|"
    r"(?:excel|word|sheets?) macros?|source code|(?:my|the|this|some) code (?:compiles?|crash\w*|runs?|prints?|fails?|does|doesn't|is|won't|has|works?)|"
    r"(?:write|fix|debug|refactor|review|clean up|run|test) (?:\w+ ){0,3}(?:code|unit tests?)(?! of conduct)|(?:debug|refactor) (?:\w+ ){0,3}(?:functions?|class|programs?|methods?)|(?:shell|command[- ]line|batch) script|"
    r"script (?:that|which|to) .{0,40}\b(?:files?|folders?|director\w+|servers?|databases?|spreadsheets?|computer|website|downloads?))(?!\w)", re.I)
# A script to be spoken, a lesson, a quiz or a plan about code is still that bot's job.
NOT_CODE = re.compile(r"\b(?:videos?|reels?|tik ?toks?|shorts|captions?|voice-?overs?|hooks?|hashtags?|posts?|lectures?|slides?|exams?|quiz|flashcards?|"
                      r"learn(?:ing)?|teach|course|tutorial|calendar|discount code|promo code)\b", re.I)
CODE_JOB = re.compile(r"\b(?:cod(?:e|ing)|programming|software|developer)\b", re.I)

_MONEY = r"(?:kr|sek|dkk|nok|eur|euros?|usd|dollars?|gbp|pounds?|bucks|crowns|[$\u20ac\u00a3])"
BUDGET = re.compile(rf"\b(?:under|below|around|about|max(?:imum)?|less than|up to|at most|within|cheaper than|for)\s+(?:[$\u20ac\u00a3]\s?\d[\d.,]*|\d[\d.,]*\s?{_MONEY}(?!\w))", re.I)
SEEK = re.compile(r"^\W*(?:(?:hey|hi|please|can you|could you|sauron|help me)[\s,]+)*(?:find|show|suggest|recommend|pick|choose|looking for|i(?:'m| am) looking for|"
                  r"i(?:'d like| want| need)|which|what(?:'s| is| are)|any|best|good)\b", re.I)
# Found with a budget too, but no product: travel, going out, services, presents and money.
NOT_GOODS = re.compile(r"\b(?:flights?|hotels?|hostels?|trains?|bus|trips?|holidays?|vacations?|airbnb|apartments?|flats?|rooms? (?:in|to rent)|rent|restaurants?|"
                       r"dinner|lunch|breakfast|recipes?|meals?|tickets?|concerts?|haircuts?|barbers?|dentists?|lessons?|courses?|memberships?|insurance|loans?|"
                       r"gifts?|presents?|jobs?|studies|videos?|posts?|calories)\b", re.I)


def coding(text: str) -> bool:
    return bool(CODE.search(text)) and not NOT_CODE.search(text)


def product_pick(text: str) -> bool:
    """He wants a product found within a budget."""
    return bool(SEEK.search(text) and BUDGET.search(text)) and not NOT_GOODS.search(text)


def owner(text: str, jobs: dict[str, list[str]]) -> list[str]:
    """The bot this wording is for, out of `jobs` {bot: its job lines}: one name, or none."""
    if coding(text):
        coder = next((p for p, lines in jobs.items() if CODE_JOB.search(" ".join(lines))), MAIN)
        return [coder] if coder in jobs else []
    if product_pick(text):
        from .expert import depth  # here: the expert package is heavier than this file
        who = depth.area(text) or ADVISOR
        return [who] if who in jobs else []
    return []
