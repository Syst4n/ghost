"""Messages about the chat itself, not a job (KHA-160, 24 Dec 2026: Chef handed "Done here close the thread" to Writer,
who opened a thread called "Close the thread" and said it was closing it. Nothing closed).

`closes`: the whole message asks to end this thread. The hub ends it itself (app._chat_send) and tells the bot so.
`about_chat`: also "thanks, that's all" or "rename this thread". Never another bot's job, so never handed over.
Only the asked-for thing happens: "that's all" on its own does not end a thread. Pure text rules, no network. A wording
or language missed here still reaches the bot, which can end its thread with hand_over (to="close").
"""
from __future__ import annotations

import re

CLOSE_TARGET = "close"  # hand_over's `to` for ending the thread it is called from
MAX_WORDS = 14  # longer messages carry a job of their own

_THREAD = r"(?:threads?|chat|conversation|convo)"
_THIS = r"(?:(?:the|this|that|our|my|current|whole) )*"
_SHUT = r"(?:close|end|finish|archive|resolve|shut|wrap up|wrap)(?: (?:down|off|out|up))?"
_EN_CLOSE = (rf"(?:{_SHUT} {_THIS}{_THREAD}(?: (?:down|off|out|up))?|(?:close|end|archive) {_THIS}(?:task|topic)|"
             rf"mark {_THIS}(?:{_THREAD}|task) (?:as )?(?:done|closed|finished|complete|completed|resolved)|"
             rf"move {_THIS}(?:{_THREAD}|task) to done|{_THIS}{_THREAD} (?:can|should) be (?:closed|ended|archived))")
_ENDED = (r"(?:(?:(?:i'm|im|i am|we're|were|we are|it's|its) )?(?:all )?(?:done|finished)(?: (?:here|now|with (?:this|it|that)))*|"
          r"(?:that's|thats|that is|that'll be|this is) (?:all|it|everything)|that will be all|"
          r"(?:nothing|no thing) (?:else|more)|all good|all set|i'm good|im good|got (?:it|what i need(?:ed)?)|"
          r"i (?:have|got) (?:everything|what i need(?:ed)?)|no need(?: (?:anymore|any more))?|(?:no )?not now|maybe later)")
_FILL = (r"(?:ok(?:ay)?|k|alright|all right|right|great|perfect|nice|good|cool|awesome|super|lovely|excellent|yes|yeah|yep|no|nope|hey|hi|"
         r"thanks(?: a lot| so much)?|thank you(?: so much| very much)?|thx|ty|cheers|please|pls|plz|just|now|so|and|then|also|well|"
         r"(?:can|could|would|will) you|you can|you may|go ahead(?: and)?|let's|lets|i want(?: you)? to|i'd like(?: you)? to|"
         r"for (?:now|today|me|tonight)|here|bye|good ?night|see you|from my side|i think|kindly|it was (?:great|good|helpful)|"
         r"good (?:job|work)|great (?:job|work)|well done|very helpful)")
CLOSE_IT = r"(?:close|end|archive) (?:it|this|this one)(?: (?:down|off|out))?"  # only next to "done here": "close it" can be a window

_SAID = re.compile(rf"(?:(?:{_FILL}|{_ENDED})(?: |$))+")
_CLOSING = re.compile(rf"(?:(?:{_FILL}|{_ENDED}) )*{_EN_CLOSE}(?: (?:{_FILL}|{_ENDED}))*")
_CLOSING_IT = re.compile(rf"(?=.*\b{_ENDED})(?:(?:{_FILL}|{_ENDED}) )*{CLOSE_IT}(?: (?:{_FILL}|{_ENDED}))*")
# Something asked of the thread, whatever else it says: "close the thread when you're done", "rename this chat to Dinner".
_EN_ASKED = re.compile(rf"\b(?:{_SHUT}|rename|reopen|re-open|open|delete|remove|clear|leave|keep|pin|mute) {_THIS}{_THREAD}\b")

# Other languages: a "close" word and a "thread" word in a short message, with no "not", "when" or question word in it.
_W = r"(?<!\w)(?:{})(?!\w)"
_OTHER = tuple((re.compile(_W.format(verb)), re.compile(_W.format(noun))) for verb, noun in (
    (r"stäng|avsluta|arkivera|stänga", r"(?:chatt)?tråden|tråd|chatten|chatt|konversationen|samtalet"),
    (r"lukk?|avslutt|afslut|arkiv[ée]r|lukke|avslutte|afslutte", r"tråden?|chatten?|samtalen?|samtalet?"),
    (r"uždaryk(?:ite)?|uždaryti|užbaik(?:ite)?|užbaigti|baik(?:ite)?|uzdaryk|uzbaik", r"gij[ąa]|pokalb[įi]"),
    (r"schlie(?:ß|ss)e?|beende|archiviere|schlie(?:ß|ss)en|beenden", r"thread|chat|unterhaltung|gespräch|konversation"),
    (r"ferme[rz]?|cl[oô]ture[rz]?", r"fil|discussion|conversation|chat|thread"),
    (r"cierra|cerrar|cierre|termina|terminar|finaliza|archiva", r"hilo|chat|conversación|conversacion|charla"),
    (r"chiudi|chiudere|termina|archivia", r"thread|chat|conversazione|discussione"),
    (r"feche?|fecha|fechar|encerr[ae]r?|termin[ae]r?|arquiv[ae]r?", r"conversa|chat|tópico|topico|thread"),
    (r"sluit|sluiten|beëindig|beeindig|archiveer", r"gesprek|chat|draad|thread|draadje"),
    (r"zamknij|zamknąć|zakończ|zakończyć|zakoncz", r"wątek|watek|czat|rozmowę|rozmowe"),
    (r"закрой(?:те)?|закрыть|заверши(?:те)?|завершить|закрий(?:те)?|закрити|заверши|завершити", r"тред|чат|ветку|беседу|разговор|диалог|тему|гілку|розмову|бесіду"),
    (r"sulje|lopeta|päätä|arkistoi", r"ketju|keskustelu|chatti|chat"),
    (r"kapat|kapatın|bitir|sonlandır|arşivle", r"konuyu|sohbeti|konuşmayı|thread'i|chati"),
    (r"[اأ]?(?:غلق|قفل|نهي|سكر|غلقي|غلقه)|سكّر|[اإ]غلاق|[اإ]نهاء|sakker|sakkir", r"(?:ال)?(?:محادثة|محادثه|دردشة|دردشه|شات|موضوع|نقاش|ثريد)|(?:el |il )?(?:chat|thread)"),
))
_NOT_NOW = re.compile(_W.format(
    r"inte|när|ikke|når|hvis|om|ne|kai|jei|nicht|nie|kein|wenn|sobald|pas|quand|lorsque|si|no|cuando|non|quando|se|não|nao|niet|"
    r"wanneer|als|gdy|kiedy|jeśli|не|когда|коли|если|якщо|älä|kun|jos|لا|ما|لما|عندما|[اإ]ذا|wie|hur|hvordan|kaip|comment|cómo|como|"
    r"come|hoe|jak|как|як|miten|nasıl|كيف") + r"|\?")
_MORE = re.compile(_W.format(r"och|og|ir|und|et|y|e|en|i|oraz|и|та|і|ja|ve|و"))  # "close it and book ...": there is a job in it too
_CJK = re.compile(r"(?:关闭|關閉|关掉|關掉|结束|結束|關上|关上)(?:一下)?(?:这个|這個|此|本|该|該)?(?:对话|對話|聊天|会话|會話|话题|話題|线程|線程|討論|讨论)|"
                  r"(?:スレッド|チャット|会話)を?(?:閉じ|終了|終わ)(?!ない)|(?:스레드|채팅|대화)(?:를|을|방을)?\s?(?:닫아|종료|끝내)|"
                  r"(?:थ्रेड|चैट|बातचीत)\s(?:को\s)?(?:बंद|खत्म|समाप्त)\s?कर")
_CJK_NOT = re.compile(r"不要|别|別|不用|先不|ないで|지\s?마|मत|吗|嗎|怎么|怎麼|什么时候|之后|之後|完成后|たら|まで")


def _plain(text: str) -> str:
    """Lower case, one line, without a leading @name, punctuation or emoji. Question marks stay: they change the meaning."""
    said = str(text or "").replace("’", "'").replace("`", "'").strip().lower()
    said = re.sub(r"^@[\w-]+[\s,:]*", "", said)
    return " ".join(re.sub(r"[^\w\s'?\u0300-\u036f\u0900-\u097f\u0610-\u065f]", " ", said).split())


def closes(text: str) -> bool:
    """True when the whole message asks to end this thread, now."""
    said = _plain(text)
    if not said or len(said.split()) > MAX_WORDS:
        return False
    english = " ".join(said.replace("?", " ").split())  # "can you close the thread?" is a request too
    if _CLOSING.fullmatch(english) or _CLOSING_IT.fullmatch(english):
        return True
    if len(said) <= 24 and _CJK.search(said) and not _CJK_NOT.search(said):
        return True
    return len(said.split()) <= 6 and not _NOT_NOW.search(said) and not _MORE.search(said) and _names_thread(said)


def _names_thread(said: str) -> bool:
    return any(verb.search(said) and noun.search(said) for verb, noun in _OTHER)


def about_chat(text: str) -> bool:
    """True for a message about this chat rather than a job: ending it, wrapping up, or something else asked of the thread."""
    if closes(text):
        return True
    said = _plain(text)
    return bool(said) and len(said.split()) <= MAX_WORDS and bool(_SAID.fullmatch(said) or _EN_ASKED.search(said) or _names_thread(said))


CLOSED = ("[Groove this chat: your owner asked to end this thread and Ghost Bot has done it: it is under Done now, and a new "
          "message here opens it again. Reply with one short line saying it is closed, in their language. Use no tools and don't "
          "hand anything over.]")
MAIN_CHAT = ("[Groove this chat: your owner asked to end this chat, but this is your main chat with them, not a thread, so there is "
             "nothing to close and nothing was closed. Say that in one short line, in their language, and that it can stay as it "
             "is. Use no tools and don't hand anything over.]")


def note(in_thread: bool) -> str:
    """What the bot is told with the message, so it only says what really happened. One line, hidden by the apps."""
    return CLOSED if in_thread else MAIN_CHAT
