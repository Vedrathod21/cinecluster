# CINECLUSTER — Model Installation & AI Backend Guide

## Shipped Models & Honest Status

| Model ID | Backend | License | Size | Status | Notes |
|---|---|---|---|---|---|
| `procedural` | `procedural` | MIT | Built-in | **VERIFIED** | Deterministic fBM generator; bit-exact reference for distributed correctness tests. |
| `cine-neural-v1` | `onnx` | MIT | 2,175 bytes | **VERIFIED** | 3-layer MLP (`MatMul`+`Add`+`Tanh`+`Sigmoid`) running on real `onnxruntime-node` CPU execution provider. |
| `sd-turbo-onnx` | `onnx` | Stability AI Community License | ~2.1 GB | **WEIGHTS NOT INSTALLED** | Open-weights latent diffusion model; requires manual download before use. Refuses procedural fallback. |
| `pytorch-sd-local` | `pytorch` | Apache-2.0 | ~4+ GB | **UNAVAILABLE IN CONTAINER** | Python `torch` + `diffusers` runtime not installed in Node container. |

## Partitioning Modes & Quality Trade-Offs

1. **`tiled_exact`**: Bit-exact pixel-local row splitting. Valid ONLY for coordinate-local models (`procedural`, `cine-neural-v1`). **Disallowed** for spatial diffusion models (`sd-turbo-onnx`) because independent tile crops lack shared global latent context and produce visible seams.
2. **`tiled_overlap`**: Expands each tile by `overlap_px` (2–64 px) and feather-blends overlap margins during stitching. Reduces boundary seams for spatial neural models, at the cost of extra border pixel compute (`2 * overlap_px * width` per interior boundary).
3. **`full_image`**: Executes the full frame on a single worker without spatial partitioning. Preserves full latent coherence across the image; parallelism occurs across batch jobs or video frames.
4. **`video_sequence`**: Distributes frames `0..N-1` with shared `prompt`, `seed`, and normalized progression `t ∈ [0, 1]`, measuring adjacent-frame vs distant-frame L1 delta for temporal coherence.

## Installing `sd-turbo-onnx` Weights (Optional External Download)

Verify you have at least **6 GB free disk space** and **4 GB free RAM**:
```bash
df -h .
free -m
mkdir -p models/sd-turbo-onnx
# Export or download ONNX Stable Diffusion Turbo UNet/VAE/TextEncoder into:
#   models/sd-turbo-onnx/unet/model.onnx
```
Once `models/sd-turbo-onnx/unet/model.onnx` exists, `GET /api/models` will report `installed: true`.
