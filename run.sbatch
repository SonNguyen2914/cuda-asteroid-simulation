#!/bin/bash
#SBATCH --account=bchn-delta-gpu
#SBATCH --partition=gpuA40x4
#SBATCH --gpus=1
#SBATCH --time=01:00:00
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=4
#SBATCH --mem=32G
#SBATCH --job-name=asteroid-sim
#SBATCH --output=slurm-%j.out

module swap cudatoolkit cuda/12.8 2>/dev/null || module load cuda/12.8 2>/dev/null || true

echo "=== Building ==="
make all

echo ""
echo "=== Step 1: CPU Baseline ==="
./cpu_baseline 10000

echo ""
echo "=== Step 2: Generate Training Data (GPU, 500K sims) ==="
mkdir -p data
./gpu_montecarlo 500000 --save

echo ""
echo "=== Step 3: Train Surrogate Model ==="
python src/train_surrogate.py --data data/training_data.csv --epochs 200

echo ""
echo "=== Step 4: Export Normalization Params ==="
python scripts/export_norm.py

echo ""
echo "=== Step 5: GPU Neural Network Inference ==="
./gpu_inference 100000

echo ""
echo "=== Step 6: Benchmarks ==="
echo "--- CPU ---"
./cpu_baseline 1000
./cpu_baseline 10000
./cpu_baseline 100000

echo "--- GPU RK4 ---"
./gpu_montecarlo 1000
./gpu_montecarlo 10000
./gpu_montecarlo 100000
./gpu_montecarlo 500000
./gpu_montecarlo 1000000

echo "--- GPU NN ---"
./gpu_inference 1000
./gpu_inference 10000
./gpu_inference 100000
./gpu_inference 500000
./gpu_inference 1000000

echo ""
echo "=== Step 7: Generate Plots ==="
mkdir -p plots
python scripts/visualize.py data/training_data.csv

echo ""
echo "=== Done ==="
