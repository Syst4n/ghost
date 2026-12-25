"""A small classifier over the bots' example messages (KHA-140): the second opinion next to "closest examples".

The closest-examples score looks at three neighbours, so one odd example could win a message. This one learns from all
examples of all bots at once (softmax regression on the same sentence vectors), on this computer, in about a second when
the examples change. example_router blends the two. Without numpy it is simply left out.
"""
from __future__ import annotations

L2 = 3e-4  # keeps the weights small, so it follows the general direction and not single examples
STEPS = 300
RATE = 4.0
MOMENTUM = 0.9


class Model:
    def __init__(self, profiles: list[str], weights, bias) -> None:
        self.profiles, self.weights, self.bias = profiles, weights, bias

    def scores(self, vec: list[float], pool: list[str]) -> dict[str, float]:
        """Log-probability per bot, up to a constant: the best one is 0."""
        import numpy as np
        z = np.asarray(vec) @ self.weights + self.bias
        out = {p: float(v) for p, v in zip(self.profiles, z) if p in pool}
        top = max(out.values(), default=0.0)
        return {p: v - top for p, v in out.items()}


def train(vectors: dict[str, list[list[float]]]) -> Model | None:
    """From {bot: vectors of its examples and job lines}. Bots with few examples count a bit more per example."""
    try:
        import numpy as np
    except ImportError:
        return None
    profiles = list(vectors)
    x = np.array([v for p in profiles for v in vectors[p]])
    y = np.eye(len(profiles))[[i for i, p in enumerate(profiles) for _ in vectors[p]]]
    each = y @ (1 / np.sqrt(y.sum(0)))
    each = (each / each.mean())[:, None]
    weights, bias = np.zeros((x.shape[1], len(profiles))), np.zeros(len(profiles))
    move_w, move_b = np.zeros_like(weights), np.zeros_like(bias)
    for _ in range(STEPS):
        z = x @ weights + bias
        q = np.exp(z - z.max(1, keepdims=True))
        off = (q / q.sum(1, keepdims=True) - y) * each
        move_w = MOMENTUM * move_w - RATE * (x.T @ off / len(x) + L2 * weights)
        move_b = MOMENTUM * move_b - RATE * off.mean(0)
        weights, bias = weights + move_w, bias + move_b
    return Model(profiles, weights, bias)
