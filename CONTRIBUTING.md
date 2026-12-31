# Contributing to BloodRaft

Thank you for your interest in **BloodRaft**!

## Prerequisites

- **Blood toolchain (`0.0.28+`)**:
  ```sh
  curl -fsSL https://blood-lang.org/install.sh | sh
  export PATH="$HOME/.blood/bin:$PATH"
  blood --version
  ```
- **Clang 16+** (for native builds and `make ui`)
- **`wasm-ld` / LLD** (for `make wasm` WebAssembly builds)

## Development Workflow

1. **Type-check & lint:**
   ```sh
   make check
   make lint
   ```
2. **Run all unit & deterministic simulation tests:**
   ```sh
   make test
   ```
3. **Run the full 1,000+ seed invariant verification suite:**
   ```sh
   make verify
   ```
4. **Run throughput & latency benchmarks:**
   ```sh
   make bench
   ```
5. **Launch the native 5-node animated visualizer:**
   ```sh
   make ui
   ```
6. **Build the zero-dependency WASM web visualizer:**
   ```sh
   make wasm
   python3 -m http.server -d web 8080
   ```

## Reproducing a Deterministic Failure Seed

Every simulation run in BloodRaft is driven by a single 64-bit integer seed (`u64`) with integer-nanosecond virtual time and zero floating-point consensus logic.

If a test or invariant check reports a failing seed `S`:

```sh
blood run bloodraft.main -- replay <SEED>
```

Running the same seed twice is guaranteed to produce a bit-for-bit identical event trace, commit log, and state hash.

## Pull Request Checklist

- `make check` and `make test` pass with zero errors.
- No floating-point arithmetic in consensus, WAL, or simulation timing logic.
- All new invariants or bug fixes include a deterministic regression seed test.
- Commits follow Conventional Commits (`feat(core):`, `fix(sim):`, `test(verify):`, `docs:`).
