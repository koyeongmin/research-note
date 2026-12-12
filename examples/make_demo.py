#!/usr/bin/env python3
"""Builds a small demo project with four experiment versions, the way an agent would leave
them, so the Research Note panel and dashboard have something to show.

    python examples/make_demo.py /tmp/rnote-demo      # needs PyTorch (CPU is fine, ~20 s)

Each version really trains a tiny CNN on a synthetic 4-class image task for a few epochs, so
the curves are real. Open the folder in Orca and press "대시보드 열기" in the side panel.
"""

import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "python"))

import rnote  # noqa: E402
import torch  # noqa: E402
import torch.nn as nn  # noqa: E402
from torch.utils.data import DataLoader, TensorDataset  # noqa: E402


# --------------------------------------------------------------------------- models per version

class Stem(nn.Sequential):
    def __init__(self, c):
        super().__init__(nn.Conv2d(3, c, 3, padding=1), nn.BatchNorm2d(c), nn.ReLU())


class ConvBlock(nn.Module):
    def __init__(self, c, residual=False):
        super().__init__()
        self.conv1 = nn.Conv2d(c, c, 3, padding=1)
        self.bn1 = nn.BatchNorm2d(c)
        self.conv2 = nn.Conv2d(c, c, 3, padding=1)
        self.bn2 = nn.BatchNorm2d(c)
        self.residual = residual

    def forward(self, x):
        y = self.bn2(self.conv2(torch.relu(self.bn1(self.conv1(x)))))
        return torch.relu(y + x) if self.residual else torch.relu(y)


class SEBlock(nn.Module):
    def __init__(self, c, r=4):
        super().__init__()
        self.pool = nn.AdaptiveAvgPool2d(1)
        self.fc1 = nn.Linear(c, c // r)
        self.fc2 = nn.Linear(c // r, c)

    def forward(self, x):
        w = torch.sigmoid(self.fc2(torch.relu(self.fc1(self.pool(x).flatten(1)))))
        return x * w[:, :, None, None]


class Net(nn.Module):
    def __init__(self, c=16, se=False, residual=False, dropout=0.0, classes=4):
        super().__init__()
        self.stem = Stem(c)
        self.layer1 = nn.Sequential(ConvBlock(c, residual), ConvBlock(c, residual))
        self.se = SEBlock(c) if se else nn.Identity()
        self.pool = nn.AdaptiveAvgPool2d(1)
        self.drop = nn.Dropout(dropout) if dropout else nn.Identity()
        self.fc = nn.Linear(c, classes)

    def forward(self, x):
        x = self.se(self.layer1(self.stem(x)))
        return self.fc(self.drop(torch.flatten(self.pool(x), 1)))


# --------------------------------------------------------------------------- data & training

def make_data(n, seed):
    g = torch.Generator().manual_seed(seed)
    y = torch.randint(0, 4, (n,), generator=g)
    x = torch.randn(n, 3, 12, 12, generator=g) * 0.8
    for i, label in enumerate(y.tolist()):  # the class lights up one quadrant
        r, c = divmod(label, 2)
        x[i, label % 3, r * 6:(r + 1) * 6, c * 6:(c + 1) * 6] += 0.6
    return TensorDataset(x, y)


def train(root, version, model, lr, epochs, flip, note, stop_after=None):
    torch.manual_seed(0)
    train_ds, val_ds = make_data(1024, 1), make_data(256, 2)
    train_dl = DataLoader(train_ds, batch_size=64, shuffle=True)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=0.01)
    loss_fn = nn.CrossEntropyLoss()
    run = rnote.log(model, hparams={"epochs": epochs, "aug.hflip": flip}, example_input=train_ds[:2][0],
                   optimizer=opt, dataloader=train_dl, loss_fn=loss_fn, version=version, name="train.py", notes=note,
                   root=root)
    best = 0.0
    for epoch in range(epochs):
        model.train()
        total = 0.0
        for xb, yb in train_dl:
            if flip:
                xb = torch.where(torch.rand(len(xb), 1, 1, 1) < 0.5, xb.flip(-1), xb)
            opt.zero_grad()
            loss = loss_fn(model(xb), yb)
            loss.backward()
            opt.step()
            total += loss.item() * len(xb)
        model.eval()
        with torch.no_grad():
            xv, yv = val_ds.tensors
            out = model(xv)
            val_loss = loss_fn(out, yv).item()
            acc = (out.argmax(1) == yv).float().mean().item()
        best = max(best, acc)
        run.log(epoch=epoch, train_loss=total / len(train_ds), val_loss=val_loss, val_acc=acc)
        if stop_after is not None and epoch + 1 >= stop_after:
            run._done = True  # leave it "running", as if training were still going
            run.flush(force=True)
            return run, best
    run.finish(best_val_acc=best)
    return run, best


def git(root, *args):
    subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)


def write_code(root, text):
    with open(os.path.join(root, "model.py"), "w", encoding="utf-8") as f:
        f.write(text)
    git(root, "add", "-A")
    git(root, "commit", "-qm", text.splitlines()[0].lstrip("# "))


def main():
    root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "rnote-demo")
    if os.path.exists(root):
        sys.exit(f"{root} already exists; pass a new folder")
    os.makedirs(os.path.join(root, ".rnote"))
    shutil.copy(os.path.join(HERE, "..", "python", "rnote.py"), os.path.join(root, ".rnote", "rnote.py"))
    git(root, "init", "-q")
    git(root, "-c", "user.name=demo", "-c", "user.email=demo@example.com", "commit", "-q", "--allow-empty", "-m", "init")
    os.environ.setdefault("GIT_AUTHOR_NAME", "demo")
    os.environ.setdefault("GIT_AUTHOR_EMAIL", "demo@example.com")
    os.environ.setdefault("GIT_COMMITTER_NAME", "demo")
    os.environ.setdefault("GIT_COMMITTER_EMAIL", "demo@example.com")
    flow = ["합성 데이터: 4클래스, 12×12 RGB, train 1024 / val 256", "정규화 없음", "DataLoader: batch 64, shuffle",
            "모델: CNN", "손실: CrossEntropy, AdamW"]

    write_code(root, "# v1 baseline CNN\n")
    v = rnote.new_version("기준 CNN", idea="가장 단순한 CNN으로 기준 성능을 잡는다.", summary="stem + ConvBlock×2 + FC.",
                         changes=["model.py: Net(c=16) 작성", "train.py: AdamW lr 1e-3, 8 epoch"],
                         hparams={"lr": 0.001, "channels": 16}, dataflow=flow, author="claude", root=root)
    _, base = train(root, v["id"], Net(), 1e-3, 8, False, "baseline")
    rnote.update_version(v["id"], root=root, status="success", metrics={"best_val_acc": round(base, 4)},
                        result=f"best val_acc {base:.3f}. 기준점으로 삼는다. 다음: 채널 주의(SE)로 특징을 강조해 본다.")

    write_code(root, "# v2 add SE block, lower lr\n")
    v = rnote.new_version("SE 블록 추가 + lr 낮춤", idea="SE 블록으로 중요한 채널을 강조하면 정확도가 오를 것.",
                         summary="layer1 뒤에 SEBlock(r=4) 추가, 안정성을 위해 lr 1e-3 → 3e-4.",
                         changes=["model.py: SEBlock 추가", "train.py: lr 1e-3 → 3e-4"],
                         hparams={"lr": 0.0003}, author="codex", root=root)
    _, best = train(root, v["id"], Net(se=True), 3e-4, 8, False, "se")
    worse = best <= base
    rnote.update_version(v["id"], root=root, status="failed" if worse else "success", metrics={"best_val_acc": round(best, 4)},
                        result=f"best val_acc {best:.3f} (기준 {base:.3f}). " + ("lr을 낮춰 8 epoch 안에 덜 수렴한 듯. "
                               "다음: lr은 되돌리고 잔차 연결 + dropout을 시도한다." if worse else "SE가 도움이 됨."))

    write_code(root, "# v3 residual + dropout + hflip\n")
    v = rnote.new_version("잔차 연결 + Dropout 0.3 + 좌우 반전", idea="잔차 연결로 학습을 안정시키고 dropout·증강으로 과적합을 줄인다.",
                         summary="ConvBlock에 skip connection, FC 앞 Dropout(0.3), 학습 시 좌우 반전. SE는 제거, lr 1e-3 복귀.",
                         changes=["model.py: ConvBlock(residual=True)", "model.py: Dropout(0.3) 추가, SEBlock 제거",
                                  "train.py: RandomHorizontalFlip", "train.py: lr 3e-4 → 1e-3"],
                         hparams={"lr": 0.001, "dropout": 0.3},
                         dataflow=flow[:1] + ["증강: 좌우 반전 p=0.5"] + flow[1:], author="claude", root=root)
    _, best3 = train(root, v["id"], Net(residual=True, dropout=0.3), 1e-3, 8, True, "residual")
    better = best3 > base
    rnote.update_version(v["id"], root=root, status="success" if better else "failed",
                        metrics={"best_val_acc": round(best3, 4)},
                        result=(f"best val_acc {best3:.3f}로 기준 {base:.3f}보다 좋음." if better else
                                f"best val_acc {best3:.3f}로 기준 {base:.3f}보다 낮음. 이 과제는 밝은 사분면 위치가 라벨이라 "
                                "좌우 반전이 라벨을 바꿔 버린다. 다음: 반전은 빼고 잔차·dropout만 유지, 채널을 늘린다."))

    write_code(root, "# v4 drop hflip, widen channels to 32\n")
    v = rnote.new_version("좌우 반전 제거 + 채널 16 → 32", idea="잘못된 증강을 빼고, 모델 용량이 부족한지 확인한다.",
                         summary="좌우 반전 제거, c=16 → 32. 잔차·dropout은 유지.",
                         changes=["train.py: RandomHorizontalFlip 제거", "model.py: Net(c=32)"],
                         hparams={"channels": 32}, dataflow=flow, author="claude", status="running", root=root)
    train(root, v["id"], Net(c=32, residual=True, dropout=0.3), 1e-3, 8, False, "wide", stop_after=3)
    print(f"demo project ready: {root}")


if __name__ == "__main__":
    main()
