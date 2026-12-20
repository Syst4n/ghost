"""KHA-133, 20 Dec 2026: every request to buy goes to the Buyer, whatever it is and in whatever language; questions and
other jobs that only mention buying do not."""
from __future__ import annotations

import pytest

from groove_hub import team_router as tr
from groove_hub.buy_intent import points_back, wants_to_buy

BUY = """buy me konjac noodles
buy me konjac noodles to spain
buy me conjak noodles
can you buy me konjac noodles
please order eggs, rice and salmon for tonight
order a pizza
order some groceries for the week
get me some oat milk
I want to buy a new phone
I need you to order toothpaste
find a recipe for ramen and order the ingredients
find the cheapest whey protein and buy it
hey, buy dental loupes for uni
purchase the Netter anatomy flashcards
reorder the vitamins I bought last time
order the new prosthodontics textbook
buy a ticket for UFC 330
get a new backpack delivered, under 50 euros
add two packs of creatine to my cart
check out my cart on Notino
grab me a phone charger
I'm out of protein, order more
Could you order me a pull-up bar for home workouts?
buy this https://www.example.com/p/1
köp konjaknudlar till mig
kan du köpa mjölk och ägg
beställ ett par handskar
nupirk man baltymų
ar gali nupirkti man kavos
užsakyk naujus batus
kauf mir bitte Nudeln
kannst du mir Reis kaufen
bestell mir eine Pizza
achète-moi du café
tu peux acheter du riz
cómprame fideos konjac
quiero comprar unos guantes
compra due pacchi di pasta
comprami del riso
koop een nieuwe oplader
kup mi ryż
купи мне лапшу
можешь заказать пиццу
اشتري لي نودلز
ممكن تشتري قهوة
帮我买面条
ラーメンを買って
라면 사줘""".splitlines()

NOT_BUY = """what can I cook with eggs and rice
what should I cook for dinner tonight
what should I buy for this recipe
which protein powder is best to buy
should I buy creatine or not
remind me to buy milk tomorrow
put buying groceries in my calendar on Saturday
add eggs to my shopping list
in what order should I study these subjects
order my notes by date
order these topics by difficulty
in order to pass the exam, what do I revise
write a caption that says buy my merch now
give me the recipe I bought the salmon for
I bought salmon, what can I make
don't buy anything yet
how do you say buy me a coffee in Arabic
teach me how to buy stocks
buy bitcoin
get me the perio lecture on scaling
get me a quick breakfast recipe
get me up to speed on my week
log lunch: the noodles I ordered
is konjac healthy
explain the order of cavity preparation steps
what is the order of eruption of the teeth
vad ska jag köpa till middag
was soll ich kaufen
ką nusipirkti vakarienei
påminn mig att köpa mjölk""".splitlines()


@pytest.mark.parametrize("text", BUY)
def test_a_request_to_buy_is_seen(text):
    assert wants_to_buy(text)


@pytest.mark.parametrize("text", NOT_BUY)
def test_other_jobs_that_mention_buying_are_not(text):
    assert not wants_to_buy(text)


def team(*ids):
    jobs = {"default": "everyday help", "chef": "food, recipes and cooking", "buyer": "buying things online"}
    return [tr.card(i, i.title(), "", jobs[i], None, i == "default") for i in ids]


def chef_wins(_text, profiles):
    return {p: (0.9 if p == "chef" else 0.05) for p in profiles}


def test_buying_wins_over_the_topic():
    cards = team("default", "chef", "buyer")
    d = tr.route("buy me a desk lamp", cards, examples=chef_wins)
    assert (d["kind"], d["bot"]) == ("bot", "buyer") and "buy" in d["reason"]
    assert tr.route("what can I cook with noodles", cards, examples=chef_wins)["bot"] == "chef"


def test_buying_is_not_a_follow_up_to_the_last_bot():
    cards = team("default", "chef", "buyer")
    assert tr.route("buy me a desk lamp", cards, last="chef", last_age=20, examples=chef_wins)["bot"] == "buyer"
    # "buy it" only makes sense to the bot that just talked about it: that bot hands the job over with the details
    assert points_back("buy it") and points_back("ok order the second one") and not points_back("buy that https://x.se/p")
    assert tr.route("buy it", cards, last="chef", last_age=20, examples=chef_wins)["bot"] == "chef"
    assert tr.route("buy it", cards, examples=chef_wins)["bot"] == "buyer"


def test_a_named_bot_and_a_team_without_a_buyer_stay_as_they_were():
    assert tr.route("@chef buy me noodles", team("default", "chef", "buyer"), examples=chef_wins)["bot"] == "chef"
    assert tr.route("buy me noodles", team("default", "chef"), examples=chef_wins)["bot"] == "chef"


def test_trial_mode_only_logs_the_buyer():
    d = tr.route("buy me a lamp", team("default", "chef", "buyer"), examples=chef_wins, topic_live=False)
    assert d["bot"] == "default" and d["shadow"]["bot"] == "buyer"
