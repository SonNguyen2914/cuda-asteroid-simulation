# GPU-Accelerated Monte Carlo Asteroid Orbit Propagation
## with Neural Network Surrogate Modeling
### CS 4220 — GPU Computing Final Project

## Overview
Monte Carlo simulation of asteroid orbits to estimate close-approach probability with Earth.
Two approaches benchmarked against a CPU baseline:
1. CUDA-parallelized RK4 numerical integration (40× speedup)
2. PyTorch-trained neural network surrogate deployed via custom CUDA inference kernel (125× speedup)

## Results (NVIDIA A40 on NCSA Delta)
| Method | 1M Simulations | Throughput | Speedup |
|--------|---------------|------------|---------|
| CPU Baseline | 44.5 sec | 22K/sec | 1× |
| GPU RK4 | 1.11 sec | 905K/sec | 40× |
| GPU Neural Net | 0.36 sec | 2.8M/sec | 125× |

- Close-approach probability: **~9.9%** (consistent across all three methods)
- Neural network surrogate accuracy: **R² = 0.999999**

## Project Structure
```
asteroid-sim/
├── include/
│   └── physics.h              # Constants, types, simulation parameters
├── src/
│   ├── cpu_baseline.c         # Phase 1: CPU sequential baseline
│   ├── gpu_montecarlo.cu      # Phase 1: CUDA RK4 Monte Carlo
│   ├── gpu_inference.cu       # Phase 2: CUDA neural network inference
│   └── train_surrogate.py     # Phase 2: PyTorch surrogate training
├── scripts/
│   ├── export_norm.py         # Convert normalization params for CUDA
│   ├── visualize.py           # Generate benchmark & heatmap plots
│   └── orbital_sim.jsx        # Interactive browser demo (React)
├── data/                      # Generated: training CSV, model weights
├── plots/                     # Generated: heatmap, benchmarks, accuracy
├── Makefile
├── run.sbatch                 # SLURM job script for Delta
└── README.md
```

## Quick Start (NCSA Delta)

### Interactive Session
```bash
srun --account=bchn-delta-gpu --partition=gpuA40x4 --gpus=1 --time=01:00:00 --mem=32G --pty bash
module swap cudatoolkit cuda/12.8

cd asteroid-sim
make all
make pipeline
```

### Batch Job
```bash
sbatch run.sbatch
```

## Step-by-Step

```bash
# 1. Build all binaries
make all

# 2. Run CPU baseline
./cpu_baseline 10000

# 3. Generate training data (500K GPU simulations)
mkdir -p data
./gpu_montecarlo 500000 --save

# 4. Train neural network surrogate
pip install --user torch numpy matplotlib --no-cache-dir
python src/train_surrogate.py --data data/training_data.csv --epochs 200

# 5. Export weights for CUDA inference
python scripts/export_norm.py

# 6. Run CUDA inference
./gpu_inference 100000

# 7. Run full benchmarks
make benchmark

# 8. Generate visualization plots
mkdir -p plots
python scripts/visualize.py data/training_data.csv
```

## Required Packages / Dependencies
- CUDA 12.8 (nvcc compiler + cuRAND library)
- GCC (for CPU baseline)
- Python 3.9+ with: PyTorch, NumPy, Matplotlib
- SLURM (for job scheduling on Delta)

## Simulation Parameters (include/physics.h)
- Timestep: 0.5 days
- Duration: ~365 days (730 steps)
- Close approach threshold: 0.05 AU (~7.48 million km)
- Position uncertainty: 10,000 km (1σ)
- Velocity uncertainty: 200 m/s (1σ)
- Asteroid: Near-Earth orbit (0.9 AU, ~33.3 km/s)
- Gravitational bodies: Sun + Earth
- Asteroid integration: 4th-order Runge-Kutta (RK4)
- Earth integration: Simplified Euler circular orbit

## Neural Network Architecture
- Input: 6 features (x, y, z, vx, vy, vz — normalized)
- Hidden: 128 → 128 → 64 (ReLU activations)
- Output: 1 (predicted closest-approach distance)
- Optimizer: Adam, lr=1e-3 with ReduceLROnPlateau scheduler
- Parameters: 25,729

## CUDA Kernels
Located in `src/gpu_montecarlo.cu` and `src/gpu_inference.cu`:
1. `init_curand` — Initialize cuRAND states for random number generation
2. `generate_initial_conditions` — Sample perturbed asteroid states from Gaussian distribution
3. `propagate_orbits` — RK4 integration of asteroid trajectory; Earth follows simplified circular orbit
4. `reduce_close_approaches` — Parallel reduction to count close approaches
5. `nn_inference` — Custom neural network forward pass (matrix multiply + ReLU)

## Plots Generated
- `heatmap.png` — Scatter of closest-approach distances vs initial perturbation
- `distance_hist.png` — Histogram of closest-approach distances (full + zoomed close-approach region)
- `benchmarks.png` — Execution time comparison + speedup chart
- `throughput.png` — Throughput scaling across simulation counts
- `surrogate_accuracy.png` — Neural net prediction vs RK4 ground truth

## Interactive Demo
`scripts/asteroid_demo.html` — standalone HTML file, open in any browser:
- Click and drag to launch asteroids
- Monte Carlo button to simulate measurement uncertainty
- Asteroid collisions, Sun breakup, Earth impacts with visual effects
- Newtonian gravity (Sun + Earth)

More detail (the same file is also at the repo root as `asteroid_demo.html`):
- Full 3D view: right-drag rotates, the wheel zooms; on touch, one finger launches and two fingers rotate and pinch-zoom; arrow keys and +/- work when the view has keyboard focus
- Launch aid while dragging: marker, arrow, live km/s readout (80 m/s per pixel) and the predicted path
- Monte Carlo: 10–200 samples of the last launch, Gaussian with σ = 0.02 AU and 500 m/s; a line under the stats reports how many samples came within 0.05 AU of Earth and how many hit
- Close approaches (< 0.05 AU) turn red and are counted; impacts flash Earth, shake the view and throw debris; asteroid–asteroid collisions and Sun breakups burst and leave debris too
- Readouts: stat cards (Active, Close approaches, Closest, Impacts, Collisions) and an on-canvas HUD with the day counter
- Extras: "Aim at Earth" (launches an impact course so a first visit shows a hit), Pause/Play, 1×/2×/4× speed, Reset view
- Same RK4 integrator and Sun + Earth gravity as the CUDA code, with a 0.1-day step and gravitational softening so it stays stable in a browser; 36 simulated days per second on any display
- No build step: one HTML file plus three.js r128 from a pinned CDN URL (with an integrity hash). `scripts/orbital_sim.jsx` is the earlier 2D React version

Tests for the demo (Playwright) are in `tests/demo/`; the requirement list they cover is `FEATURES-INVENTORY.md`.

## Delta-Specific Notes
- cuRAND library path: `/opt/nvidia/cuda-12.8/targets/x86_64-linux/lib`
- GPU architecture flag: `sm_86` for A40, `sm_80` for A100, `sm_90` for H200
- Module: `module swap cudatoolkit cuda/12.8`
- PyTorch: `pip install --user torch --no-cache-dir`
