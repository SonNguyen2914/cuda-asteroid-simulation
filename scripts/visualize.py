"""
Generate visualization plots for the demo:
1. Heatmap of closest-approach distances
2. Benchmark charts (CPU vs GPU RK4 vs GPU NN)
3. Throughput scaling chart

Usage:
    python scripts/visualize.py data/training_data.csv
"""

import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import os

AU = 1.496e11

def plot_heatmap(csv_path, output_path='plots/heatmap.png'):
    data = np.loadtxt(csv_path, delimiter=',', skiprows=1)
    x_perturb = (data[:, 0] - np.mean(data[:, 0])) / 1e6
    y_perturb = (data[:, 1] - np.mean(data[:, 1])) / 1e6
    min_dist = data[:, 6] / AU

    fig, ax = plt.subplots(1, 1, figsize=(10, 8))
    sc = ax.scatter(x_perturb, y_perturb, c=min_dist, cmap='hot_r', s=1, alpha=0.5)
    cbar = plt.colorbar(sc, ax=ax)
    cbar.set_label('Closest Approach Distance (AU)', fontsize=12)
    ax.set_xlabel('X Position Perturbation (x1000 km)', fontsize=12)
    ax.set_ylabel('Y Position Perturbation (x1000 km)', fontsize=12)
    ax.set_title('Monte Carlo Asteroid Closest Approach Distribution', fontsize=14)
    plt.tight_layout()
    plt.savefig(output_path, dpi=150)
    print(f"Saved {output_path}")


def plot_distance_histogram(csv_path, output_path='plots/distance_hist.png'):
    data = np.loadtxt(csv_path, delimiter=',', skiprows=1)
    min_dist = data[:, 6] / AU
    close_count = np.sum(min_dist < 0.05)
    close_pct = 100.0 * close_count / len(min_dist)

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(14, 6))

    # Left: full distribution with log y-axis
    ax1.hist(min_dist, bins=150, color='#378ADD', edgecolor='#185FA5', alpha=0.8)
    ax1.axvline(x=0.05, color='#E24B4A', linestyle='--', linewidth=2, label='Close approach threshold (0.05 AU)')
    ax1.set_yscale('log')
    ax1.set_xlabel('Closest Approach Distance (AU)', fontsize=12)
    ax1.set_ylabel('Count (log scale)', fontsize=12)
    ax1.set_title('Full Distribution (500K simulations)', fontsize=13)
    ax1.legend(fontsize=10)
    ax1.grid(True, alpha=0.3, axis='y')

    # Right: zoomed into close-approach region (< 0.06 AU)
    close_dists = min_dist[min_dist < 0.06]
    ax2.hist(close_dists, bins=60, color='#E24B4A', edgecolor='#B33030', alpha=0.8)
    ax2.axvline(x=0.05, color='#E24B4A', linestyle='--', linewidth=2)
    ax2.set_xlabel('Closest Approach Distance (AU)', fontsize=12)
    ax2.set_ylabel('Count', fontsize=12)
    ax2.set_title(f'Close Approaches Only ({close_count:,} / {len(min_dist):,} = {close_pct:.1f}%)', fontsize=13)
    ax2.grid(True, alpha=0.3, axis='y')

    # Annotate
    ax2.annotate(f'{close_pct:.1f}% of trajectories\npass within 0.05 AU',
                 xy=(0.025, ax2.get_ylim()[1]*0.7), fontsize=11, fontweight='bold',
                 color='#B33030', ha='center')

    plt.tight_layout()
    plt.savefig(output_path, dpi=150)
    print(f"Saved {output_path}")


def plot_benchmarks(output_path='plots/benchmarks.png'):
    sim_counts = [1000, 10000, 100000, 500000, 1000000]
    labels = ['1K', '10K', '100K', '500K', '1M']

    # Actual benchmark data from Delta A40 (tuned parameters: 9.9% close approach rate)
    cpu_times = [0.0445, 0.4451, 4.4506, 22.25, 44.50]  # extrapolated for 500K, 1M
    gpu_rk4   = [0.0241, 0.0242, 0.1182, 0.5646, 1.1055]
    gpu_nn    = [0.00601, 0.00846, 0.03852, 0.17820, 0.35502]

    fig, axes = plt.subplots(1, 2, figsize=(14, 6))

    # Execution time
    ax = axes[0]
    ax.plot(labels, cpu_times, 'o-', label='CPU Baseline', linewidth=2, color='#888780', markersize=8)
    ax.plot(labels, gpu_rk4, 's-', label='GPU RK4', linewidth=2, color='#378ADD', markersize=8)
    ax.plot(labels, gpu_nn, '^-', label='GPU Neural Net', linewidth=2, color='#1D9E75', markersize=8)
    ax.set_yscale('log')
    ax.set_xlabel('Number of Simulations', fontsize=12)
    ax.set_ylabel('Execution Time (seconds)', fontsize=12)
    ax.set_title('Execution Time Comparison', fontsize=14)
    ax.legend(fontsize=11)
    ax.grid(True, alpha=0.3)

    # Speedup
    ax = axes[1]
    speedup_rk4 = [c / g for c, g in zip(cpu_times, gpu_rk4)]
    speedup_nn = [c / g for c, g in zip(cpu_times, gpu_nn)]

    x = np.arange(len(labels))
    width = 0.35
    ax.bar(x - width/2, speedup_rk4, width, label='GPU RK4 vs CPU', color='#378ADD')
    ax.bar(x + width/2, speedup_nn, width, label='GPU Neural Net vs CPU', color='#1D9E75')
    ax.set_xticks(x)
    ax.set_xticklabels(labels)
    ax.set_xlabel('Number of Simulations', fontsize=12)
    ax.set_ylabel('Speedup (x)', fontsize=12)
    ax.set_title('Speedup over CPU Baseline', fontsize=14)
    ax.legend(fontsize=11)
    ax.grid(True, alpha=0.3, axis='y')

    for i, (r, n) in enumerate(zip(speedup_rk4, speedup_nn)):
        ax.text(i - width/2, r + 1, f'{r:.0f}x', ha='center', va='bottom', fontsize=9, fontweight='bold')
        ax.text(i + width/2, n + 1, f'{n:.0f}x', ha='center', va='bottom', fontsize=9, fontweight='bold')

    plt.tight_layout()
    plt.savefig(output_path, dpi=150)
    print(f"Saved {output_path}")


def plot_throughput(output_path='plots/throughput.png'):
    labels = ['1K', '10K', '100K', '500K', '1M']

    # Actual throughput data from Delta A40 (tuned parameters)
    cpu_tp   = [22457, 22467, 22469, 22469, 22469]
    rk4_tp   = [41558, 413325, 846293, 885617, 904560]
    nn_tp    = [166478, 1182422, 2595998, 2805908, 2816753]

    fig, ax = plt.subplots(figsize=(10, 6))
    ax.plot(labels, cpu_tp, 'o-', label='CPU Baseline', linewidth=2, color='#888780', markersize=8)
    ax.plot(labels, rk4_tp, 's-', label='GPU RK4', linewidth=2, color='#378ADD', markersize=8)
    ax.plot(labels, nn_tp, '^-', label='GPU Neural Net', linewidth=2, color='#1D9E75', markersize=8)
    ax.set_yscale('log')
    ax.set_xlabel('Number of Simulations', fontsize=12)
    ax.set_ylabel('Throughput (sims/sec)', fontsize=12)
    ax.set_title('Throughput Scaling on NVIDIA A40', fontsize=14)
    ax.legend(fontsize=11)
    ax.grid(True, alpha=0.3)

    ax.annotate('2.8M sims/sec', xy=(4, 2816753), xytext=(3.2, 4000000),
                fontsize=10, color='#1D9E75', fontweight='bold',
                arrowprops=dict(arrowstyle='->', color='#1D9E75'))
    ax.annotate('905K sims/sec', xy=(4, 904560), xytext=(3.2, 500000),
                fontsize=10, color='#378ADD', fontweight='bold',
                arrowprops=dict(arrowstyle='->', color='#378ADD'))

    plt.tight_layout()
    plt.savefig(output_path, dpi=150)
    print(f"Saved {output_path}")


def plot_surrogate_accuracy(csv_path, output_path='plots/surrogate_accuracy.png'):
    """Compare RK4 ground truth vs neural net predictions on test set."""
    data = np.loadtxt(csv_path, delimiter=',', skiprows=1)

    # Use last 20% as test set (same split as training)
    n_test = int(0.2 * len(data))
    test_data = data[-n_test:]
    y_true = test_data[:, 6] / AU

    # Load model and predict (if torch available)
    try:
        import torch
        import sys
        sys.path.insert(0, 'src')
        from train_surrogate import SurrogateNet

        norm = np.load('data/norm_params.npz')
        X_test = test_data[:, :6]
        X_norm = (X_test - norm['X_mean']) / (norm['X_std'] + 1e-15)

        model = SurrogateNet().double()
        model.load_state_dict(torch.load('data/surrogate_model.pt', map_location='cpu'))
        model.eval()

        with torch.no_grad():
            X_t = torch.tensor(X_norm, dtype=torch.float64)
            pred_norm = model(X_t).numpy().flatten()
        y_pred = pred_norm * float(norm['y_std']) + float(norm['y_mean'])
        y_pred = y_pred / AU

        fig, axes = plt.subplots(1, 2, figsize=(14, 6))

        # Scatter: predicted vs actual
        ax = axes[0]
        ax.scatter(y_true, y_pred, s=1, alpha=0.3, color='#378ADD')
        lims = [min(y_true.min(), y_pred.min()), max(y_true.max(), y_pred.max())]
        ax.plot(lims, lims, 'r--', linewidth=1.5, label='Perfect prediction')
        ax.set_xlabel('RK4 Ground Truth (AU)', fontsize=12)
        ax.set_ylabel('Neural Net Prediction (AU)', fontsize=12)
        ax.set_title('Surrogate Model Accuracy', fontsize=14)
        ax.legend(fontsize=11)
        ax.grid(True, alpha=0.3)

        # Error distribution
        ax = axes[1]
        errors = (y_pred - y_true) * AU / 1e6  # error in 1000 km
        ss_res = np.sum((y_pred - y_true) ** 2)
        ss_tot = np.sum((y_true - np.mean(y_true)) ** 2)
        r2 = 1 - ss_res / ss_tot
        ax.hist(errors, bins=100, color='#1D9E75', edgecolor='#0F6E56', alpha=0.8)
        ax.set_xlabel('Prediction Error (x1000 km)', fontsize=12)
        ax.set_ylabel('Count', fontsize=12)
        ax.set_title(f'Error Distribution (R² = {r2:.6f})', fontsize=14)
        ax.grid(True, alpha=0.3, axis='y')

        plt.tight_layout()
        plt.savefig(output_path, dpi=150)
        print(f"Saved {output_path}")

    except ImportError:
        print("PyTorch not available, skipping surrogate accuracy plot")


if __name__ == '__main__':
    os.makedirs('plots', exist_ok=True)

    import sys
    csv_path = sys.argv[1] if len(sys.argv) > 1 else 'data/training_data.csv'

    print("Generating plots...\n")
    plot_heatmap(csv_path)
    plot_distance_histogram(csv_path)
    plot_benchmarks()
    plot_throughput()
    plot_surrogate_accuracy(csv_path)
    print("\nAll plots saved to plots/")
