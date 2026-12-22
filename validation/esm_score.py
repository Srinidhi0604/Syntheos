"""ESM-2 zero-shot mutation scores for the S669 variants.

Usage: python esm_score.py <seqs_json> <out_json> [model_name]

Two scoring modes, both standard in the zero-shot literature (Meier et al. 2021):
  wt_marginal     - one forward pass per chain, read logits at the mutated site
                    off the unmasked sequence.
  masked_marginal - mask the mutated site, forward, then read its logits. One
                    pass per unique position; the stronger of the two.

Score = log p(mut) - log p(wt) at the site. Higher = better tolerated, so a
positive correlation with S669 ddG (negative = destabilizing) is the agreement
direction.
"""
import json
import sys
import time

import torch
import esm

seqs_path, out_path = sys.argv[1:3]
model_name = sys.argv[3] if len(sys.argv) > 3 else "esm2_t33_650M_UR50D"

proteins = json.load(open(seqs_path))["proteins"]

model, alphabet = getattr(esm.pretrained, model_name)()
model.eval()
converter = alphabet.get_batch_converter()
torch.set_grad_enabled(False)

results = {}
started = time.time()

for n, (key, entry) in enumerate(sorted(proteins.items()), 1):
    seq = entry["seq"]
    variants = entry["variants"]
    if not variants:
        continue

    _, _, tokens = converter([(key, seq)])
    # token layout: [cls] + residues + [eos], so sequence position p (1-based)
    # sits at token index p.
    wt_logprobs = torch.log_softmax(model(tokens)["logits"][0], dim=-1)

    positions = sorted({v["pos"] for v in variants})
    masked_logprobs = {}
    for i in range(0, len(positions), 8):
        chunk = positions[i:i + 8]
        batch = tokens.repeat(len(chunk), 1)
        for row, pos in enumerate(chunk):
            batch[row, pos] = alphabet.mask_idx
        out = torch.log_softmax(model(batch)["logits"], dim=-1)
        for row, pos in enumerate(chunk):
            masked_logprobs[pos] = out[row, pos]

    for v in variants:
        wt_tok = alphabet.get_idx(v["wt"])
        mut_tok = alphabet.get_idx(v["mut"])
        pos = v["pos"]
        results[v["variant"]] = {
            "experimental_ddg": v["experimental_ddg"],
            "esm_wt_marginal": float(wt_logprobs[pos, mut_tok] - wt_logprobs[pos, wt_tok]),
            "esm_masked_marginal": float(masked_logprobs[pos][mut_tok] - masked_logprobs[pos][wt_tok]),
        }

    print(f"[{n}/{len(proteins)}] {key} len={len(seq)} "
          f"{len(variants)} variants {time.time() - started:.0f}s", flush=True)

json.dump({"model": model_name, "scores": results}, open(out_path, "w"), indent=1)
print(f"wrote {len(results)} scores in {time.time() - started:.0f}s")
