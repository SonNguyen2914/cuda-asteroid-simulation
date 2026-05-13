"""Convert norm_params.npz to a flat binary file for CUDA inference."""
import numpy as np
import struct

d = np.load('data/norm_params.npz')
with open('data/norm_params.bin', 'wb') as f:
	for v in d['X_mean']:
		f.write(struct.pack('d', v))
	for v in d['X_std']:
		f.write(struct.pack('d', v))
	f.write(struct.pack('d', float(d['y_mean'])))
	f.write(struct.pack('d', float(d['y_std'])))

print("Exported data/norm_params.bin")
