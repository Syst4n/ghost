"""A sent file keeps its own name. Run: python -m pytest tests/test_upload_name.py"""
from groove_hub.app import upload_name


def test_names_stay_as_sent():
    for name in ("Untitled document.docx", "Dana's résumé (2).docx", "كشف الحساب.pdf", "notes & plan, v1.2.txt", "Airport"):
        assert upload_name(name) == name


def test_what_a_path_or_the_message_cannot_hold_is_replaced():
    assert upload_name('a/b\\c:d"e`f[g].pdf') == "a_b_c_d_e_f_g_.pdf"
    assert upload_name("../../x.txt") == ".._.._x.txt"
    assert upload_name("evil\u202efdp.exe") == "evil_fdp.exe"
    assert upload_name("  ") == upload_name("...") == "file"
    long = upload_name("x" * 300 + ".docx")
    assert len(long) == 120 and long.endswith(".docx")
