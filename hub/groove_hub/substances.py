"""Names of supplements and medicines, for Sauron's topic pick (KHA-140).

The small sentence model has never met most of them, so "how does <name> work" looked like nothing any bot does and the
main bot got it. plain() swaps the name for "this supplement" or "this medicine", which the model does know. Only the
pick sees that: the bot always gets the message as it was written.
"""
from __future__ import annotations

import re

SUPPLEMENTS = """
5 htp|5-htp|acetyl l carnitine|agmatine|alpha gpc|alpha lipoic acid|apigenin|arginine|ashwagandha|astaxanthin|bacopa|bcaas?|
berberine|beta alanine|biotin|black seed oil|boron|bpc 157|bpc-157|bromelain|carnitine|cbd oil|chondroitin|chromium picolinate|citicoline|
citrulline|cistanche|coenzyme q10|coq10|collagen peptides|cordyceps|creatine|curcumin|dhea|dim supplement|dong quai|echinacea|eaas?|
electrolyte tablets|elderberry|eleuthero|evening primrose oil|fadogia(?: agrestis)?|fenugreek|fish oil|forskolin|gaba supplement|ginkgo(?: biloba)?|
ginseng|glucosamine|glutamine|glutathione|glycine|gotu kola|green tea extract|hmb|holy basil|horny goat weed|huperzine(?: a)?|
inositol|kava|krill oil|kratom|l[ -]?(?:theanine|carnitine|citrulline|arginine|glutamine|tyrosine|lysine|tryptophan)|lions? mane|lion's mane|
lysine|maca(?: root)?|magnesium(?: \\w+ate)?|melatonin|methylfolate|milk thistle|moringa|msm|mucuna(?: pruriens)?|nac|nad\\+?|nmn|nootropics?|
omega[ -]?3s?|phosphatidylserine|pine pollen|piracetam|probiotics?|psyllium(?: husk)?|pqq|quercetin|red yeast rice|reishi|resveratrol|
rhodiola(?: rosea)?|sam-?e|saw palmetto|sea moss|selenium|shatavari|shilajit|spermidine|spirulina|st\\.? john'?s wort|taurine|theacrine|
theanine|tongkat(?: ali)?|tribulus(?: terrestris)?|triphala|tudca|turkesterone|ecdysterone|tyrosine|ubiquinol|urolithin a|valerian(?: root)?|
vitamin (?:a|b ?\\d{1,2}|b|c|d ?3?|e|k ?2?)|whey|yohimbine|zinc|zma
"""
MEDICINES = """
acetaminophen|adderall|advil|allopurinol|amlodipine|antacids?|antibiotics?|antidepressants?|antihistamines?|aspirin|beta[ -]?blockers?|
bisoprolol|bupropion|buspirone|cetirizine|citalopram|clopidogrel|codeine|concerta|cortisone|dextroamphetamine|diclofenac|digoxin|
diphenhydramine|escitalopram|fentanyl|finasteride|furosemide|gabapentin|hydrocortisone|hydroxyzine|insulin|isotretinoin|accutane|
ketamine|ketorolac|lamotrigine|levothyroxine|lexapro|lisdexamfetamine|lithium carbonate|loperamide|loratadine|metamizole|
methylphenidate|minoxidil|mirtazapine|modafinil|montelukast|morphine|naltrexone|naloxone|nurofen|oxycodone|ozempic|paracetamol|penicillin|
prednisolone|prednisone|pregabalin|propecia|prozac|pseudoephedrine|quetiapine|ritalin|salbutamol|sertraline|spironolactone|ssris?|snris?|
tramadol|tranexamic acid|tretinoin|trazodone|tylenol|valium|venlafaxine|viagra|vyvanse|warfarin|wegovy|xanax|xylometazoline|zoloft|zyrtec
"""
# How medicine names end, so a name that is not on the list still counts (three letters or more in front).
ENDINGS = ("sartan|statin|olol|azole|cillin|mycin|cycline|floxacin|triptyline|oxetine|azepam|azolam|caine|profen|parin|formin|"
           "gliptin|gliflozin|glutide|tidine|dronate|setron|triptan|denafil|dalafil|methasone|prazole|ciclovir|cyclovir|dopril|lapril|sinopril|mipril")


def _names(text: str) -> str:
    return text.replace("\n", "")  # the look-ahead after a name makes the longest one win, in any order


SUPPLEMENT = re.compile(rf"(?<![\w-])(?:{_names(SUPPLEMENTS)})(?![\w-])", re.IGNORECASE)
MEDICINE = re.compile(rf"(?<![\w-])(?:{_names(MEDICINES)}|[a-z]{{3,}}(?:{ENDINGS})s?|statins?)(?![\w-])", re.IGNORECASE)


def plain(text: str) -> str:
    """The message with supplement and medicine names swapped for words the sentence model knows."""
    return MEDICINE.sub("this medicine", SUPPLEMENT.sub("this supplement", text))
