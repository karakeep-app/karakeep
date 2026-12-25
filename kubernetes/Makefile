OUTPUT_FILE := _manifest.yaml

KUSTOMIZE_BUILD := kustomize build .

all: build

$(OUTPUT_FILE):
	$(KUSTOMIZE_BUILD) > $(OUTPUT_FILE)

build: clean $(OUTPUT_FILE)

deploy: $(OUTPUT_FILE)
	kubectl apply -f $(OUTPUT_FILE)

clean:
	rm -f $(OUTPUT_FILE)

.PHONY: all build deploy clean
