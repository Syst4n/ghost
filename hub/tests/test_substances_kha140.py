"""KHA-140: supplement and medicine names the sentence model doesn't know, and wording that names the job."""
from __future__ import annotations

import pytest

from groove_hub import example_router as er
from groove_hub.substances import plain


@pytest.mark.parametrize("said, seen", [
    ("How does tongkat ali work?", "How does this supplement work?"),
    ("how does maca root work", "how does this supplement work"),
    ("is l-theanine safe", "is this supplement safe"),
    ("how does omeprazole work", "how does this medicine work"),
    ("can I mix ibuprofen and zinc", "can I mix this medicine and this supplement"),
    ("vitamin D3 dose", "this supplement dose"),
])
def test_names_become_words_the_model_knows(said, seen):
    assert plain(said) == seen


@pytest.mark.parametrize("said", ["move it to april", "pack a snack", "how does a microwave work", "what is the capital of Norway",
                                  "write a caption about the magazine", "plan my week"])
def test_ordinary_messages_stay_as_they_are(said):
    assert plain(said) == said


def test_the_wording_decides_for_quizzes_and_own_lectures():
    assert list(er.asked_bonus("quiz me on how this medicine works")) == ["recall"]
    assert list(er.asked_bonus("what do my lecture notes say about it")) == ["librarian"]
    assert er.asked_bonus("how does this medicine work") == {}
    assert er.asked_bonus("remind me to print the slides") == {}
