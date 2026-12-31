BLOOD ?= $(shell command -v blood 2>/dev/null || echo $(HOME)/.blood/bin/blood)
HAS_CLANG := $(shell command -v clang 2>/dev/null)
TEST_ENGINE := $(if $(HAS_CLANG),,--engine vm)
BUILD_DIR := build

.PHONY: check test verify bench ui wasm clean lint

check:
	$(BLOOD) check

lint:
	$(BLOOD) lint

test:
	$(BLOOD) test $(TEST_ENGINE)

verify:
	$(BLOOD) test $(TEST_ENGINE) -k verify

bench:
	$(BLOOD) run bloodraft.main -- bench

ui:
	$(BLOOD) run bloodraft.ui.app.main

wasm:
	mkdir -p $(BUILD_DIR) web
	$(BLOOD) build bloodraft --target wasm32-unknown-unknown --emit cdylib -o web/bloodraft.wasm

clean:
	rm -rf $(BUILD_DIR) web/bloodraft.wasm bloodraft *.wal *.trace
