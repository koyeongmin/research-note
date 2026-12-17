// rnote.log's architecture with several models and external (library) models: a backbone from an
// installed library is one box, each of several models gets its own paths. Needs Python with torch
// (skipped without it); the "library" is a package under a site-packages folder made for the test.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { assert, test } from 'orca/testing'
import { buildView, collapsibleGroups, defaultOpen, diffArchitectures } from '../editor/graph'
import type { Architecture } from './model'

const helper = new URL('../python/rnote.py', import.meta.url).pathname

function torchPython(): string | null {
  for (const exe of ['python3', 'python']) {
    try {
      execFileSync(exe, ['-c', 'import torch'], { stdio: 'ignore' })
      return exe
    } catch {
      // try the next
    }
  }
  return null
}

const LIB = `
import torch.nn as nn
class Backbone(nn.Module):
    def __init__(self):
        super().__init__()
        self.stem = nn.Conv2d(3, 8, 3, padding=1)
        self.blocks = nn.Sequential(nn.Conv2d(8, 8, 3, padding=1), nn.ReLU(), nn.Conv2d(8, 8, 3, padding=1), nn.ReLU())
        self.pool = nn.AdaptiveAvgPool2d(1)
    def forward(self, x):
        return self.pool(self.blocks(self.stem(x))).flatten(1)
`

const SCRIPT = `
import json, sys
sys.path.insert(0, sys.argv[1]); sys.path.insert(0, sys.argv[2])
import torch, torch.nn as nn, rnote
from fakelib import Backbone

class Head(nn.Module):
    def __init__(self, d=8, n=4):
        super().__init__(); self.fc1 = nn.Linear(d, 16); self.act = nn.ReLU(); self.fc2 = nn.Linear(16, n)
    def forward(self, x): return self.fc2(self.act(self.fc1(x)))

class Method(nn.Module):
    def __init__(self):
        super().__init__()
        self.backbone = Backbone()
        for p in self.backbone.parameters(): p.requires_grad = False
        self.head = Head()
    def forward(self, x): return self.head(self.backbone(x))

x = torch.randn(2, 3, 8, 8)
out = {
  "auto": rnote.extract_architecture(Method(), x),
  "traced": rnote.extract_architecture(Method(), x, external=False),
  "marked": rnote.extract_architecture(Method(), x, external={"head": "my checkpoint"}),
  "lib_alone": rnote.extract_architecture(Backbone(), x),
  "gan": rnote.extract_architecture({"generator": Head(4, 8), "discriminator": Head(8, 1)},
                                    {"generator": torch.randn(2, 4), "discriminator": torch.randn(2, 8)},
                                    links=[("generator", "discriminator")]),
  "kd": rnote.extract_architecture({"teacher": Backbone(), "student": Method()}, x),
}
print(json.dumps(out))
`

test('architecture: a library backbone is one box, several models each get their paths', () => {
  const py = torchPython()
  if (!py) return // Python with torch is not installed
  const dir = mkdtempSync(join(tmpdir(), 'rnote-arch-'))
  const site = join(dir, 'lib', 'site-packages')
  mkdirSync(join(site, 'fakelib'), { recursive: true })
  writeFileSync(join(site, 'fakelib', '__init__.py'), LIB)
  writeFileSync(join(dir, 'probe.py'), SCRIPT)
  const res = JSON.parse(execFileSync(py, [join(dir, 'probe.py'), dirname(helper), site], { encoding: 'utf8', cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] })) as Record<string, Architecture>

  // the installed backbone: one node, frozen, its insides only in the module tree
  const auto = res.auto
  const bb = auto.nodes.find((n) => n.label === 'backbone')!
  assert.deepEqual(bb.external, { lib: 'fakelib', frozen: true })
  assert.deepEqual(bb.outShape, [2, 8])
  assert.ok(!auto.nodes.some((n) => n.label.startsWith('backbone.')), 'nothing traced inside it')
  assert.ok(auto.modules!.some((m) => m.path === 'backbone.blocks.0'), 'what it holds is listed')
  assert.equal(auto.modules!.find((m) => m.path === 'backbone')!.trainable, 0)
  assert.equal(auto.approximate, false)
  // external=False traces it; a dict marks more, with where they come from
  assert.ok(res.traced.nodes.some((n) => n.label === 'backbone.blocks.0'))
  assert.ok(!res.traced.nodes.some((n) => n.external))
  assert.deepEqual(res.marked.nodes.find((n) => n.label === 'head')!.external, { lib: '', source: 'my checkpoint', frozen: false })
  // a library model on its own is drawn whole
  assert.ok(res.lib_alone.nodes.some((n) => n.label === 'blocks.0') && !res.lib_alone.nodes.some((n) => n.external))

  // two models: their paths under their names, the link drawn, the totals added up
  const gan = res.gan
  assert.deepEqual(gan.models!.map((m) => [m.name, m.modelClass]), [['generator', 'Head'], ['discriminator', 'Head']])
  assert.equal(gan.totalParams, gan.models!.reduce((a, m) => a + (m.totalParams ?? 0), 0))
  assert.ok(gan.nodes.some((n) => n.id === 'generator.fc1' && n.label === 'generator.fc1' && n.group === 'generator'))
  assert.ok(gan.edges.some(([a, b]) => a === 'output:generator' && b === 'input:discriminator.x'))
  assert.deepEqual(gan.inputShape, { generator: [2, 4], discriminator: [2, 8] })
  assert.deepEqual(collapsibleGroups(gan), ['generator', 'discriminator'])
  const view = buildView(gan, diffArchitectures(gan, null), new Set())
  assert.deepEqual(view.nodes.filter((n) => n.kind === 'group').map((n) => n.id), ['group:generator', 'group:discriminator'])

  // a library model among several (a teacher) is one box; the student keeps its own external backbone box
  const kd = res.kd
  const teacher = kd.nodes.find((n) => n.id === 'teacher')!
  assert.equal(teacher.external?.lib, 'fakelib')
  assert.deepEqual(teacher.outShape, [2, 8])
  assert.ok(kd.nodes.find((n) => n.label === 'student.backbone')?.external?.frozen)
  assert.deepEqual([...defaultOpen(kd, 0)], ['student'])
  JSON.stringify(kd)
})
