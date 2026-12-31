# BloodRaft

[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![CI](https://github.com/ValenBloodhunter/clot/actions/workflows/ci.yml/badge.svg)](https://github.com/ValenBloodhunter/clot/actions/workflows/ci.yml)
[![Pages](https://github.com/ValenBloodhunter/clot/actions/workflows/pages.yml/badge.svg)](https://github.com/ValenBloodhunter/clot/actions/workflows/pages.yml)

**A crash-safe Raft consensus engine written in [Blood](https://github.com/anomalyco/blood) with TigerBeetle-style Deterministic Simulation Testing (DST), formally-checked safety & linearizability invariants, and a live animated 5-node visualizer (native GPU + 184 KB WebAssembly).**

---

## Architecture: One Raft Core, Four `needs` Effects

BloodRaft uses Blood's explicit `needs` effect system (`Clock`, `Network`, `Storage`, `Rng`) so the **exact same `RaftNode` implementation** runs untouched across deterministic simulation, formal invariant verification, benchmarks, the native GPU visualizer, and the browser WASM build—zero mocks bypassing real state transitions and zero floating-point arithmetic in consensus, WAL, or virtual timing.

```mermaid
flowchart TB
    Core["RaftNode Core (src/core/raft.blood)<br/>Elections · Fast Backtracking · Snapshots · Binary Codec · CRC32 WAL · KV"]

    Core -->|"needs { Clock, Network, Storage, Rng }"| Effects["Explicit Blood Services (src/core/effects.blood)"]

    Effects --> Sim["Deterministic Simulator (src/sim/)<br/>Single u64 Seed · Integer-ns Clock · Asymmetric Partitions · Power Cuts"]
    Effects --> Verify["Formal Verification (src/verify/)<br/>1,000+ Chaos Seeds · Linearizability · Counterexample Shrinker"]
    Effects --> Bench["Benchmark Runner (src/bench/)<br/>Throughput & p50/p99/p99.9 Latency Histograms"]
    Effects --> UI["Animated 5-Node Visualizers (src/ui/ + web/)<br/>Native GPU (pkg/ui) & 184 KB WASM Canvas Host"]
```

---

## Verified Invariants

Every simulation tick across **1,000+ randomized chaos fault seeds** (combining symmetric & asymmetric partitions, packet drops/duplication/reordering, clock skew, clean node kills, mid-WAL-write power cuts, and restarts) is checked against:

| Invariant | Verification Method | Status |
|---|---|---|
| **Election Safety** | At most one leader elected per term across the entire cluster timeline | Verified (1,000/1,000 seeds) |
| **Log Matching** | Identical `(index, term)` implies identical prefix of all preceding entries | Verified (1,000/1,000 seeds) |
| **Leader Completeness** | Every entry committed in term `T` is present in all leaders for terms `> T` | Verified (1,000/1,000 seeds) |
| **State Machine Safety** | Equal `last_applied` implies bit-identical KV state hash across all nodes | Verified (1,000/1,000 seeds) |
| **Strict Linearizability** | Real-time precedence + reference KV replay over all `Put`/`Get`/`Delete`/`Cas` ops | Verified (1,000/1,000 seeds) |
| **WAL Crash-Safety** | CRC32-protected binary WAL safely discards torn/corrupted power-cut tails | Verified (200+ truncation fuzz trials) |
| **Liveness Under Recovery** | After partitions heal, cluster elects leader and commits new writes within bounded ticks | Verified (1,000/1,000 seeds) |
| **Bit-Exact Determinism** | Same 64-bit seed produces identical event trace hash and final state digest | Verified |

---

## Measured Benchmarks

Measured locally with `make bench` (`blood run --release bloodraft.main -- bench`, Blood `0.0.28`, Clang 22, Linux x86-64):

| Benchmark | Workload | Measured Result |
|---|---|---|
| **Chaos Fault-Seed Verification** | 200 5-node chaos seeds (partitions + power cuts + per-tick invariants) | **2,302 seeds/sec** (86 ms total) |
| **End-to-End Replicated Commits** | 500 5-node KV `Put` commits (Raft + binary RPC codec + CRC32 WAL) | **29,836 commits/sec** (16 ms total) |
| **Commit Latency (`min / p50`)** | Full 5-node consensus round-trip | **13.7 us / 33.2 us** (13,666 ns / 33,233 ns) |
| **Commit Latency (`p99 / p99.9 / max`)** | Full 5-node consensus round-trip | **50.3 us / 61.5 us / 78.8 us** |
| **WASM Binary Size** | `blood build bloodraft --target wasm32-unknown-unknown --emit cdylib` | **184 KB** (`web/bloodraft.wasm`) |

---

## Quickstart

### Prerequisites
- [Blood toolchain](https://github.com/anomalyco/blood) (`0.0.28+`)
- Clang 16+ and LLD (`wasm-ld` for WebAssembly builds)

### Common Commands

```sh
# Type-check the entire project
make check

# Run all unit tests + 1,000-seed deterministic chaos verification suite
make test

# Run only the formal verification suite
make verify

# Run release-mode throughput and p50/p99/p99.9 latency benchmarks
make bench

# Launch the native GPU-accelerated 5-node animated visualizer
make ui

# Build the 184 KB WebAssembly web visualizer and preview locally
make wasm
python3 -m http.server -d web 8080
```

### Reproducing Any Failure Seed

Every run is driven by a single 64-bit seed (`u64`). Replay any seed bit-for-bit or run the counterexample shrinker:

```sh
blood run --release bloodraft.main -- sim 1365
blood run --release bloodraft.main -- replay 1365
blood run --release bloodraft.main -- verify 1000
blood run --release bloodraft.main -- shrink 42 --inject-bug
```

---

## License

Copyright 2026 Debashis Das (`ValenBloodhunter`). Licensed under the [Apache License, Version 2.0](LICENSE).
