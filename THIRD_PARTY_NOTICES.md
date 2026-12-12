# Third-party components

Local inference uses [Ollama](https://github.com/ollama/ollama) and the Qwen3 4B model. Their respective licenses and notices apply. Downloaded runtime binaries, model weights, user papers and workspace records are excluded from source control.

External scholarly data is retrieved from DOI registries, OpenAlex, Crossref, Europe PMC and publisher sites. Paper access and reuse rights remain those of the original source. EvidenceLab does not bypass authentication or publisher access restrictions.

Charts use [Vega](https://github.com/vega/vega) 5.30.0 and [Vega-Lite](https://github.com/vega/vega-lite) 5.21.0 (BSD-3-Clause), served from `static/vendor/`.

The 3D structure pane uses [iCn3D](https://github.com/ncbi/icn3d) 3.55.0 by NCBI, with its bundled three.js, plus [jQuery](https://jquery.com/) 3.5.0 and [jQuery UI](https://jqueryui.com/) 1.13.2 (MIT). They are served from `static/vendor/icn3d/` and taken unchanged from the NCBI iCn3D site. iCn3D is a United States Government Work, with one exception: it includes DelPhi code, licensed by Columbia University, that does not permit commercial use without permission from the DelPhi project. The pane does not use the DelPhi electrostatics feature. Check iCn3D's `LICENSE.md` before any commercial release. three.js is MIT. The bundled Line Awesome fonts are SIL OFL 1.1.

Structure data: experimental structures come from the [RCSB PDB](https://www.rcsb.org/), and predicted models from [AlphaFold DB](https://alphafold.ebi.ac.uk/) (CC BY 4.0; Jumper et al., *Nature* 2021, and Varadi et al., *Nucleic Acids Res.* 2024). Protein names and cross-references come from [UniProt](https://www.uniprot.org/) (CC BY 4.0). The offline files in `static/data/pdb/` are unmodified downloads from these sources.

Predicted structures for pasted sequences come from [ESMFold](https://github.com/facebookresearch/esm) (Lin et al., *Science* 2023; MIT licence) through the public [ESM Atlas](https://esmatlas.com/) API. Interface icons are from [Lucide](https://lucide.dev/) (ISC licence), copied into `static/icons.svg`.
