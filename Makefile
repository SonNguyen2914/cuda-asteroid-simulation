# Makefile for GPU-Accelerated Monte Carlo Asteroid Orbit Propagation
# Tested on NCSA Delta with cuda/12.8 module

NVCC = nvcc
CC = gcc
NVCC_FLAGS = -O3 -arch=sm_86 -I include
CC_FLAGS = -O3 -I include

# Delta-specific: cuRAND library path
CURAND_LIB = -L/opt/nvidia/cuda-12.8/targets/x86_64-linux/lib -lcurand

all: cpu_baseline gpu_montecarlo gpu_inference

cpu_baseline: src/cpu_baseline.c include/physics.h
	$(CC) $(CC_FLAGS) -o cpu_baseline src/cpu_baseline.c -lm

gpu_montecarlo: src/gpu_montecarlo.cu include/physics.h
	$(NVCC) $(NVCC_FLAGS) -o gpu_montecarlo src/gpu_montecarlo.cu $(CURAND_LIB)

gpu_inference: src/gpu_inference.cu include/physics.h
	$(NVCC) $(NVCC_FLAGS) -o gpu_inference src/gpu_inference.cu

clean:
	rm -f cpu_baseline gpu_montecarlo gpu_inference
	rm -f data/training_data.csv data/surrogate_weights.bin data/norm_params.*

# ---------- Full Pipeline ----------

# Step 1: Run CPU baseline (small)
run_cpu:
	./cpu_baseline 10000 --save

# Step 2: Generate training data with GPU (large)
generate_data:
	mkdir -p data
	./gpu_montecarlo 500000 --save

# Step 3: Train surrogate model
train:
	python src/train_surrogate.py --data data/training_data.csv --epochs 200

# Step 4: Export normalization params for CUDA
export_norm:
	python scripts/export_norm.py

# Step 5: Run GPU inference
run_inference:
	./gpu_inference 100000

# Step 6: Visualize
visualize:
	mkdir -p plots
	python scripts/visualize.py data/training_data.csv

# Run full pipeline
pipeline: all generate_data train export_norm run_inference visualize
	@echo "=== Full pipeline complete ==="

# Benchmark across simulation counts
benchmark: cpu_baseline gpu_montecarlo gpu_inference
	@echo "=== Benchmarking ==="
	@echo "--- CPU ---"
	./cpu_baseline 1000
	./cpu_baseline 10000
	./cpu_baseline 100000
	@echo "--- GPU RK4 ---"
	./gpu_montecarlo 1000
	./gpu_montecarlo 10000
	./gpu_montecarlo 100000
	./gpu_montecarlo 500000
	./gpu_montecarlo 1000000
	@echo "--- GPU Neural Net ---"
	./gpu_inference 1000
	./gpu_inference 10000
	./gpu_inference 100000
	./gpu_inference 500000
	./gpu_inference 1000000

.PHONY: all clean run_cpu generate_data train export_norm run_inference visualize pipeline benchmark
