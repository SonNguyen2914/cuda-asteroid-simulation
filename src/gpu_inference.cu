#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <string.h>
#include <cuda_runtime.h>
#include <curand_kernel.h>
#include "../include/physics.h"

#define BLOCK_SIZE 256
#define MAX_LAYERS 10
#define MAX_NEURONS 128

#define CUDA_CHECK(call) do { \
	cudaError_t err = call; \
	if (err != cudaSuccess) { \
		fprintf(stderr, "CUDA error at %s:%d: %s\n", __FILE__, __LINE__, \
				cudaGetErrorString(err)); \
		exit(1); \
	} \
} while(0)

// ---------- Host: Load weights from binary file ----------
typedef struct {
	int n_layers;
	int in_features[MAX_LAYERS];
	int out_features[MAX_LAYERS];
	double *weights[MAX_LAYERS];   // row-major (out x in)
	double *biases[MAX_LAYERS];
} ModelWeights;

// Normalization parameters
typedef struct {
	double X_mean[STATE_DIM];
	double X_std[STATE_DIM];
	double y_mean;
	double y_std;
} NormParams;

ModelWeights load_weights(const char *path) {
	ModelWeights m;
	FILE *fp = fopen(path, "rb");
	if (!fp) { fprintf(stderr, "Cannot open %s\n", path); exit(1); }

	fread(&m.n_layers, sizeof(int), 1, fp);
	printf("Loading model: %d layers\n", m.n_layers);

	for (int i = 0; i < m.n_layers; i++) {
		fread(&m.in_features[i], sizeof(int), 1, fp);
		fread(&m.out_features[i], sizeof(int), 1, fp);

		int w_size = m.out_features[i] * m.in_features[i];
		m.weights[i] = (double*)malloc(w_size * sizeof(double));
		m.biases[i] = (double*)malloc(m.out_features[i] * sizeof(double));

		fread(m.weights[i], sizeof(double), w_size, fp);
		fread(m.biases[i], sizeof(double), m.out_features[i], fp);

		printf("  Layer %d: %d -> %d\n", i, m.in_features[i], m.out_features[i]);
	}
	fclose(fp);
	return m;
}

// ---------- Device: Forward pass for one sample ----------
// Flat weight arrays on device, layer offsets precomputed on host
__global__ void nn_inference(double *d_inputs,       // (n, 6) normalized inputs
							double *d_outputs,      // (n,) predictions (normalized)
							double *d_weights,      // all weights concatenated
							double *d_biases,       // all biases concatenated
							int *d_layer_dims,      // [in0, out0, in1, out1, ...]
							int *d_weight_offsets,   // cumulative weight offsets
							int *d_bias_offsets,     // cumulative bias offsets
							int n_layers, int n) {
	int idx = blockIdx.x * blockDim.x + threadIdx.x;
	if (idx >= n) return;

	// Temporary buffers for intermediate activations
	double buf_a[MAX_NEURONS], buf_b[MAX_NEURONS];
	double *curr = buf_a, *next = buf_b;

	// Load input
	for (int j = 0; j < STATE_DIM; j++) {
		curr[j] = d_inputs[idx * STATE_DIM + j];
	}

	// Forward through layers
	for (int l = 0; l < n_layers; l++) {
		int in_f = d_layer_dims[l * 2];
		int out_f = d_layer_dims[l * 2 + 1];
		int w_off = d_weight_offsets[l];
		int b_off = d_bias_offsets[l];
		int is_last = (l == n_layers - 1);

		for (int j = 0; j < out_f; j++) {
			double sum = d_biases[b_off + j];
			for (int k = 0; k < in_f; k++) {
				sum += d_weights[w_off + j * in_f + k] * curr[k];
			}
			// ReLU for hidden layers, linear for output
			next[j] = (!is_last && sum < 0.0) ? 0.0 : sum;
		}

		// Swap buffers
		double *tmp = curr; curr = next; next = tmp;
	}

	d_outputs[idx] = curr[0];
}

// ---------- Main ----------
int main(int argc, char **argv) {
	int n_sims = 100000;
	if (argc > 1) n_sims = atoi(argv[1]);

	const char *weights_path = "data/surrogate_weights.bin";
	const char *norm_path = "data/norm_params.bin";

	printf("=== GPU Neural Network Inference ===\n");
	printf("Simulations: %d\n\n", n_sims);

	// Load model weights
	ModelWeights model = load_weights(weights_path);

	// Load normalization parameters (simple binary format)
	// We'll load from a separate binary file created by a helper script
	NormParams norm;
	{
		FILE *fp = fopen(norm_path, "rb");
		if (!fp) {
			fprintf(stderr, "Cannot open %s\n", norm_path);
			fprintf(stderr, "Run: python scripts/export_norm.py first\n");
			exit(1);
		}
		fread(norm.X_mean, sizeof(double), STATE_DIM, fp);
		fread(norm.X_std, sizeof(double), STATE_DIM, fp);
		fread(&norm.y_mean, sizeof(double), 1, fp);
		fread(&norm.y_std, sizeof(double), 1, fp);
		fclose(fp);
	}

	// Generate initial conditions on GPU (same as Phase 1)
	double nom_x = 0.9 * AU, nom_y = 0.0, nom_z = 0.0;
	double nom_vx = 0.0, nom_vy = 33300.0, nom_vz = 0.0;
	double pos_sigma = 1e7, vel_sigma = 200.0;

	int grid_size = (n_sims + BLOCK_SIZE - 1) / BLOCK_SIZE;

	// Allocate and generate initial conditions on host (for simplicity)
	double *h_inputs = (double*)malloc(n_sims * STATE_DIM * sizeof(double));
	srand(42);
	for (int i = 0; i < n_sims; i++) {
		// Box-Muller
		auto randn = []() -> double {
			double u1 = (double)rand() / RAND_MAX;
			double u2 = (double)rand() / RAND_MAX;
			if (u1 < 1e-15) u1 = 1e-15;
			return sqrt(-2.0 * log(u1)) * cos(2.0 * M_PI * u2);
		};
		double raw[STATE_DIM] = {
			nom_x  + pos_sigma * randn(),
			nom_y  + pos_sigma * randn(),
			nom_z  + pos_sigma * randn(),
			nom_vx + vel_sigma * randn(),
			nom_vy + vel_sigma * randn(),
			nom_vz + vel_sigma * randn()
		};
		// Normalize
		for (int j = 0; j < STATE_DIM; j++) {
			h_inputs[i * STATE_DIM + j] = (raw[j] - norm.X_mean[j]) / (norm.X_std[j] + 1e-15);
		}
	}

	// Flatten weights/biases and compute offsets
	int total_weights = 0, total_biases = 0;
	int weight_offsets[MAX_LAYERS], bias_offsets[MAX_LAYERS];
	int layer_dims[MAX_LAYERS * 2];

	for (int i = 0; i < model.n_layers; i++) {
		weight_offsets[i] = total_weights;
		bias_offsets[i] = total_biases;
		layer_dims[i*2] = model.in_features[i];
		layer_dims[i*2+1] = model.out_features[i];
		total_weights += model.out_features[i] * model.in_features[i];
		total_biases += model.out_features[i];
	}

	double *all_weights = (double*)malloc(total_weights * sizeof(double));
	double *all_biases = (double*)malloc(total_biases * sizeof(double));
	for (int i = 0; i < model.n_layers; i++) {
		int w_size = model.out_features[i] * model.in_features[i];
		memcpy(all_weights + weight_offsets[i], model.weights[i], w_size * sizeof(double));
		memcpy(all_biases + bias_offsets[i], model.biases[i], model.out_features[i] * sizeof(double));
	}

	// Device allocations
	double *d_inputs, *d_outputs, *d_weights, *d_biases;
	int *d_layer_dims, *d_weight_offsets, *d_bias_offsets;

	CUDA_CHECK(cudaMalloc(&d_inputs, n_sims * STATE_DIM * sizeof(double)));
	CUDA_CHECK(cudaMalloc(&d_outputs, n_sims * sizeof(double)));
	CUDA_CHECK(cudaMalloc(&d_weights, total_weights * sizeof(double)));
	CUDA_CHECK(cudaMalloc(&d_biases, total_biases * sizeof(double)));
	CUDA_CHECK(cudaMalloc(&d_layer_dims, model.n_layers * 2 * sizeof(int)));
	CUDA_CHECK(cudaMalloc(&d_weight_offsets, model.n_layers * sizeof(int)));
	CUDA_CHECK(cudaMalloc(&d_bias_offsets, model.n_layers * sizeof(int)));

	CUDA_CHECK(cudaMemcpy(d_inputs, h_inputs, n_sims * STATE_DIM * sizeof(double), cudaMemcpyHostToDevice));
	CUDA_CHECK(cudaMemcpy(d_weights, all_weights, total_weights * sizeof(double), cudaMemcpyHostToDevice));
	CUDA_CHECK(cudaMemcpy(d_biases, all_biases, total_biases * sizeof(double), cudaMemcpyHostToDevice));
	CUDA_CHECK(cudaMemcpy(d_layer_dims, layer_dims, model.n_layers * 2 * sizeof(int), cudaMemcpyHostToDevice));
	CUDA_CHECK(cudaMemcpy(d_weight_offsets, weight_offsets, model.n_layers * sizeof(int), cudaMemcpyHostToDevice));
	CUDA_CHECK(cudaMemcpy(d_bias_offsets, bias_offsets, model.n_layers * sizeof(int), cudaMemcpyHostToDevice));

	// Run inference
	cudaEvent_t start, stop;
	cudaEventCreate(&start);
	cudaEventCreate(&stop);

	cudaEventRecord(start);
	nn_inference<<<grid_size, BLOCK_SIZE>>>(
		d_inputs, d_outputs, d_weights, d_biases,
		d_layer_dims, d_weight_offsets, d_bias_offsets,
		model.n_layers, n_sims);
	cudaEventRecord(stop);
	cudaEventSynchronize(stop);

	float ms_inference;
	cudaEventElapsedTime(&ms_inference, start, stop);

	// Copy results back and denormalize
	double *h_outputs = (double*)malloc(n_sims * sizeof(double));
	CUDA_CHECK(cudaMemcpy(h_outputs, d_outputs, n_sims * sizeof(double), cudaMemcpyDeviceToHost));

	int close_count = 0;
	double total_dist = 0.0, global_min = 1e30;
	for (int i = 0; i < n_sims; i++) {
		double pred = h_outputs[i] * norm.y_std + norm.y_mean;
		if (pred < 0.0) pred = 0.0;  // clamp negative predictions
		h_outputs[i] = pred;
		total_dist += pred;
		if (pred < global_min) global_min = pred;
		if (pred < CLOSE_APPROACH_DIST) close_count++;
	}

	printf("\n--- Results ---\n");
	printf("Inference time:       %.4f ms\n", ms_inference);
	printf("Close approaches:     %d / %d (%.4f%%)\n",
		close_count, n_sims, 100.0 * close_count / n_sims);
	printf("Mean predicted dist:  %.6f AU\n", total_dist / n_sims / AU);
	printf("Min predicted dist:   %.6f AU\n", global_min / AU);
	printf("Throughput:           %.0f sims/sec\n", n_sims / (ms_inference / 1000.0));

	// Cleanup
	free(h_inputs); free(h_outputs); free(all_weights); free(all_biases);
	for (int i = 0; i < model.n_layers; i++) {
		free(model.weights[i]); free(model.biases[i]);
	}
	cudaFree(d_inputs); cudaFree(d_outputs); cudaFree(d_weights);
	cudaFree(d_biases); cudaFree(d_layer_dims);
	cudaFree(d_weight_offsets); cudaFree(d_bias_offsets);
	cudaEventDestroy(start); cudaEventDestroy(stop);

	return 0;
}
