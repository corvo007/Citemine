import json
import urllib.request
import os

# We will construct a clean, self-contained Jupyter Notebook for Kaggle.
notebook = {
 "cells": [
  {
   "cell_type": "markdown",
   "metadata": {},
   "source": [
    "# CiteMine: Distilling a Hierarchical Sentence/Chunk Classifier\n",
    "### Coarse-Grained (IMRAD Recovery) + Fine-Grained (Rhetorical Moves & Research Gaps)\n",
    "\n",
    "**Objective**:\n",
    "1. **Recover missing IMRAD sections** (`Introduction`, `Methods`, `Results`, `Discussion`) when PDF extraction loses headers.\n",
    "2. **Mine research gaps & rhetorical moves** (`Prior Evidence & Gaps`, `Objectives`, `Limitations`, `Future Outlook`).\n",
    "3. **Distill into a lightweight ~22M model** (`sentence-transformers/all-MiniLM-L6-v2`), export to **ONNX** for millisecond-level local deployment in CiteMine."
   ]
  },
  {
   "cell_type": "markdown",
   "metadata": {},
   "source": [
    "## 1. Environment & Setup\n",
    "Ensure GPU is enabled (Settings -> Accelerator -> GPU T4 x 2 or P100)."
   ]
  },
  {
   "cell_type": "code",
   "execution_count": None,
   "metadata": {},
   "outputs": [],
   "source": [
    "!pip install -q transformers datasets accelerate evaluate onnx onnxruntime scikit-learn"
   ]
  },
  {
   "cell_type": "markdown",
   "metadata": {},
   "source": [
    "## 2. Dataset Preparation: Combining PubMed RCT + Quintile Position + Rhetorical Rules\n",
    "We use the open **PubMed 20k RCT** benchmark (Dernoncourt & Lee) as the golden backbone, augmenting it with:\n",
    "- **Position conditioning**: `[Q1]` ~ `[Q5]` quintile tokens prefixed to each sentence.\n",
    "- **Hierarchical Composite Labels**: Mapping coarse IMRAD sections to fine-grained rhetorical roles."
   ]
  },
  {
   "cell_type": "code",
   "execution_count": None,
   "metadata": {},
   "outputs": [],
   "source": [
    "import urllib.request\n",
    "import re\n",
    "import pandas as pd\n",
    "import numpy as np\n",
    "\n",
    "# Composite Label Space\n",
    "# Coarse section = Prefix (INTRO, METHODS, RESULTS, DISC)\n",
    "# Fine role = Suffix\n",
    "LABEL_MAP = {\n",
    "    \"INTRO_BACKGROUND\": 0,    # Broad & specific background\n",
    "    \"INTRO_GAP\": 1,           # Research gaps, unsolved problems, contradictions\n",
    "    \"INTRO_OBJECTIVE\": 2,     # Hypothesis, purpose of this paper\n",
    "    \"METHODS_DESIGN\": 3,      # Cohort, study model, experimental setup\n",
    "    \"METHODS_PROTOCOL\": 4,    # Detailed assays, procedures, statistical analysis\n",
    "    \"RESULTS_DATA\": 5,        # Quantitative outcomes, measurements\n",
    "    \"RESULTS_FINDING\": 6,     # Qualitative findings, observations\n",
    "    \"DISC_SYNTHESIS\": 7,      # Mechanism, comparison with literature\n",
    "    \"DISC_LIMITATION\": 8,     # Study weaknesses, unmet needs, roadblocks\n",
    "    \"DISC_FUTURE\": 9,         # Translational horizons, future perspectives\n",
    "}\n",
    "INV_LABEL_MAP = {v: k for k, v in LABEL_MAP.items()}\n",
    "\n",
    "# Regex triggers for fine-grained splitting\n",
    "GAP_PATTERNS = re.compile(r\"\\b(however|remain|remains|elusive|unclear|poorly|unknown|controversy|controversial|lack|lacks|challenge|challenges|despite|unmet|bottleneck)\\b\", re.IGNORECASE)\n",
    "FUTURE_PATTERNS = re.compile(r\"\\b(future|promising|potential|warrants|further study|perspective|broadly applicable|translational|next steps)\\b\", re.IGNORECASE)\n",
    "PROTOCOL_PATTERNS = re.compile(r\"\\b(incubated|administered|measured|performed|analyzed|stained|centrifuged|p <|p=|anova|t-test|cohort|dose|mg/kg)\\b\", re.IGNORECASE)\n",
    "\n",
    "def download_and_parse_pubmed_rct(split=\"train\"):\n",
    "    url = f\"https://raw.githubusercontent.com/Franck-Dernoncourt/pubmed-rct/master/PubMed_20k_RCT_numbers_replaced_with_at_sign/{split}.txt\"\n",
    "    print(f\"Downloading {split} set from {url}...\")\n",
    "    req = urllib.request.Request(url, headers={\"User-Agent\": \"Mozilla/5.0\"})\n",
    "    with urllib.request.urlopen(req) as resp:\n",
    "        lines = resp.read().decode(\"utf-8\").splitlines()\n",
    "    \n",
    "    records = []\n",
    "    current_abstract = []\n",
    "    \n",
    "    for line in lines:\n",
    "        line = line.strip()\n",
    "        if not line:\n",
    "            if current_abstract:\n",
    "                total_lines = len(current_abstract)\n",
    "                for idx, (raw_label, text) in enumerate(current_abstract):\n",
    "                    rel_pos = idx / max(1, total_lines - 1)\n",
    "                    quintile = min(5, int(rel_pos * 5) + 1) # Q1 to Q5\n",
    "                    \n",
    "                    # Refine raw label to hierarchical composite label\n",
    "                    if raw_label == \"BACKGROUND\":\n",
    "                        if GAP_PATTERNS.search(text) and quintile >= 2:\n",
    "                            label = \"INTRO_GAP\"\n",
    "                        else:\n",
    "                            label = \"INTRO_BACKGROUND\"\n",
    "                    elif raw_label == \"OBJECTIVE\":\n",
    "                        label = \"INTRO_OBJECTIVE\"\n",
    "                    elif raw_label == \"METHODS\":\n",
    "                        if PROTOCOL_PATTERNS.search(text):\n",
    "                            label = \"METHODS_PROTOCOL\"\n",
    "                        else:\n",
    "                            label = \"METHODS_DESIGN\"\n",
    "                    elif raw_label == \"RESULTS\":\n",
    "                        if \"@\" in text or \"%\" in text or \"p <\" in text:\n",
    "                            label = \"RESULTS_DATA\"\n",
    "                        else:\n",
    "                            label = \"RESULTS_FINDING\"\n",
    "                    elif raw_label == \"CONCLUSIONS\":\n",
    "                        if GAP_PATTERNS.search(text):\n",
    "                            label = \"DISC_LIMITATION\"\n",
    "                        elif FUTURE_PATTERNS.search(text):\n",
    "                            label = \"DISC_FUTURE\"\n",
    "                        else:\n",
    "                            label = \"DISC_SYNTHESIS\"\n",
    "                    else:\n",
    "                        continue\n",
    "                    \n",
    "                    # Format with explicit position prefix token\n",
    "                    formatted_text = f\"[Q{quintile}] [POS {rel_pos:.2f}] {text}\"\n",
    "                    records.append({\n",
    "                        \"text\": formatted_text,\n",
    "                        \"raw_text\": text,\n",
    "                        \"quintile\": quintile,\n",
    "                        \"rel_pos\": rel_pos,\n",
    "                        \"label\": LABEL_MAP[label],\n",
    "                        \"label_name\": label,\n",
    "                        \"coarse_label\": label.split(\"_\")[0]\n",
    "                    })\n",
    "                current_abstract = []\n",
    "        elif line.startswith(\"###\"):\n",
    "            current_abstract = []\n",
    "        else:\n",
    "            parts = line.split(\"\\t\", 1)\n",
    "            if len(parts) == 2:\n",
    "                current_abstract.append((parts[0].strip(), parts[1].strip()))\n",
    "                \n",
    "    df = pd.DataFrame(records)\n",
    "    print(f\"Loaded {len(df)} sentences for {split}.\")\n",
    "    return df\n",
    "\n",
    "train_df = download_and_parse_pubmed_rct(\"train\")\n",
    "val_df = download_and_parse_pubmed_rct(\"dev\")\n",
    "print(\"\\nSample records:\")\n",
    "display(train_df[[\"text\", \"label_name\", \"coarse_label\"]].head(8))\n",
    "print(\"\\nClass distribution:\")\n",
    "print(train_df[\"label_name\"].value_counts())"
   ]
  },
  {
   "cell_type": "markdown",
   "metadata": {},
   "source": [
    "## 3. Tokenization & HuggingFace Dataset\n",
    "We use **`sentence-transformers/all-MiniLM-L6-v2`** (22.7M parameters) as our student model.\n",
    "It is tiny, accurate, and runs fast on CPU/CoreML."
   ]
  },
  {
   "cell_type": "code",
   "execution_count": None,
   "metadata": {},
   "outputs": [],
   "source": [
    "from transformers import AutoTokenizer, AutoModelForSequenceClassification, TrainingArguments, Trainer\n",
    "from datasets import Dataset\n",
    "import evaluate\n",
    "\n",
    "MODEL_ID = \"sentence-transformers/all-MiniLM-L6-v2\"\n",
    "tokenizer = AutoTokenizer.from_pretrained(MODEL_ID)\n",
    "\n",
    "# Add position special tokens\n",
    "special_tokens = [\"[Q1]\", \"[Q2]\", \"[Q3]\", \"[Q4]\", \"[Q5]\"]\n",
    "tokenizer.add_special_tokens({\"additional_special_tokens\": special_tokens})\n",
    "\n",
    "# Sample a manageable subset for rapid Kaggle testing (e.g. 50k train, 10k val) or use full dataset\n",
    "train_sub = train_df.sample(n=min(60000, len(train_df)), random_state=42).reset_index(drop=True)\n",
    "val_sub = val_df.sample(n=min(10000, len(val_df)), random_state=42).reset_index(drop=True)\n",
    "\n",
    "def tokenize_fn(batch):\n",
    "    return tokenizer(batch[\"text\"], padding=\"max_length\", truncation=True, max_length=128)\n",
    "\n",
    "ds_train = Dataset.from_pandas(train_sub[[\"text\", \"label\"]]).map(tokenize_fn, batched=True)\n",
    "ds_val = Dataset.from_pandas(val_sub[[\"text\", \"label\"]]).map(tokenize_fn, batched=True)"
   ]
  },
  {
   "cell_type": "markdown",
   "metadata": {},
   "source": [
    "## 4. Model Instantiation & Training\n",
    "Train for 2-3 epochs with AdamW and cosine decay."
   ]
  },
  {
   "cell_type": "code",
   "execution_count": None,
   "metadata": {},
   "outputs": [],
   "source": [
    "model = AutoModelForSequenceClassification.from_pretrained(\n",
    "    MODEL_ID,\n",
    "    num_labels=len(LABEL_MAP),\n",
    "    id2label=INV_LABEL_MAP,\n",
    "    label2id=LABEL_MAP\n",
    ")\n",
    "model.resize_token_embeddings(len(tokenizer))\n",
    "\n",
    "accuracy_metric = evaluate.load(\"accuracy\")\n",
    "f1_metric = evaluate.load(\"f1\")\n",
    "\n",
    "def compute_metrics(eval_pred):\n",
    "    logits, labels = eval_pred\n",
    "    preds = np.argmax(logits, axis=-1)\n",
    "    acc = accuracy_metric.compute(predictions=preds, references=labels)[\"accuracy\"]\n",
    "    f1 = f1_metric.compute(predictions=preds, references=labels, average=\"weighted\")[\"f1\"]\n",
    "    \n",
    "    # Also evaluate Coarse (IMRAD) accuracy!\n",
    "    coarse_preds = [INV_LABEL_MAP[p].split(\"_\")[0] for p in preds]\n",
    "    coarse_labels = [INV_LABEL_MAP[l].split(\"_\")[0] for l in labels]\n",
    "    coarse_acc = (np.array(coarse_preds) == np.array(coarse_labels)).mean()\n",
    "    \n",
    "    return {\n",
    "        \"fine_accuracy\": acc,\n",
    "        \"fine_f1\": f1,\n",
    "        \"coarse_imrad_accuracy\": coarse_acc\n",
    "    }\n",
    "\n",
    "training_args = TrainingArguments(\n",
    "    output_dir=\"./citemine_discourse_model\",\n",
    "    evaluation_strategy=\"epoch\",\n",
    "    save_strategy=\"epoch\",\n",
    "    learning_rate=3e-5,\n",
    "    per_device_train_batch_size=32,\n",
    "    per_device_eval_batch_size=64,\n",
    "    num_train_epochs=2,\n",
    "    weight_decay=0.01,\n",
    "    warmup_ratio=0.1,\n",
    "    logging_steps=100,\n",
    "    load_best_model_at_end=True,\n",
    "    metric_for_best_model=\"coarse_imrad_accuracy\",\n",
    "    fp16=True,\n",
    "    report_to=\"none\"\n",
    ")\n",
    "\n",
    "trainer = Trainer(\n",
    "    model=model,\n",
    "    args=training_args,\n",
    "    train_dataset=ds_train,\n",
    "    eval_dataset=ds_val,\n",
    "    tokenizer=tokenizer,\n",
    "    compute_metrics=compute_metrics\n",
    ")\n",
    "\n",
    "trainer.train()"
   ]
  },
  {
   "cell_type": "markdown",
   "metadata": {},
   "source": [
    "## 5. In-Depth Evaluation & Breakdown"
   ]
  },
  {
   "cell_type": "code",
   "execution_count": None,
   "metadata": {},
   "outputs": [],
   "source": [
    "from sklearn.metrics import classification_report\n",
    "\n",
    "eval_res = trainer.predict(ds_val)\n",
    "preds = np.argmax(eval_res.predictions, axis=-1)\n",
    "labels = eval_res.label_ids\n",
    "\n",
    "print(\"=== FINE-GRAINED RHETORICAL CLASSIFICATION ===\")\n",
    "target_names = [INV_LABEL_MAP[i] for i in range(len(LABEL_MAP))]\n",
    "print(classification_report(labels, preds, target_names=target_names))\n",
    "\n",
    "print(\"\\n=== COARSE IMRAD SECTION RECOVERY ===\")\n",
    "coarse_preds = [INV_LABEL_MAP[p].split(\"_\")[0] for p in preds]\n",
    "coarse_labels = [INV_LABEL_MAP[l].split(\"_\")[0] for l in labels]\n",
    "print(classification_report(coarse_labels, coarse_preds))"
   ]
  },
  {
   "cell_type": "markdown",
   "metadata": {},
   "source": [
    "## 6. Export to ONNX (Ready for CiteMine @citemine/docext)\n",
    "Export the PyTorch model to a single self-contained ONNX file with dynamic axes."
   ]
  },
  {
   "cell_type": "code",
   "execution_count": None,
   "metadata": {},
   "outputs": [],
   "source": [
    "import torch\n",
    "import onnxruntime as ort\n",
    "\n",
    "model.eval()\n",
    "onnx_model_path = \"citemine_discourse_classifier.onnx\"\n",
    "dummy_input = tokenizer(\"[Q2] [POS 0.35] However, the therapeutic efficacy remains unknown.\", return_tensors=\"pt\")\n",
    "\n",
    "torch.onnx.export(\n",
    "    model.cpu(),\n",
    "    (dummy_input[\"input_ids\"], dummy_input[\"attention_mask\"]),\n",
    "    onnx_model_path,\n",
    "    input_names=[\"input_ids\", \"attention_mask\"],\n",
    "    output_names=[\"logits\"],\n",
    "    dynamic_axes={\n",
    "        \"input_ids\": {0: \"batch_size\", 1: \"sequence_length\"},\n",
    "        \"attention_mask\": {0: \"batch_size\", 1: \"sequence_length\"},\n",
    "        \"logits\": {0: \"batch_size\"}\n",
    "    },\n",
    "    opset_version=14\n",
    ")\n",
    "print(f\"ONNX model exported to {onnx_model_path} ({os.path.getsize(onnx_model_path) / (1024*1024):.1f} MB)\")\n",
    "\n",
    "# Verification with ONNX Runtime\n",
    "session = ort.InferenceSession(onnx_model_path)\n",
    "test_sentences = [\n",
    "    (\"[Q1] [POS 0.10] Boron neutron capture therapy is a promising binary targeted radiotherapy for malignant tumors.\"),\n",
    "    (\"[Q2] [POS 0.30] However, selective accumulation of boron compounds in tumor tissue remains a critical challenge.\"),\n",
    "    (\"[Q4] [POS 0.80] Here, we investigated the intracellular uptake kinetics using ICP-MS.\"),\n",
    "    (\"[Q3] [POS 0.50] Cells were cultured in RPMI-1640 medium containing 10% FBS at 37 C.\"),\n",
    "    (\"[Q4] [POS 0.70] The tumor-to-blood ratio reached 4.2 at 6 hours post-injection (p < 0.01).\"),\n",
    "    (\"[Q5] [POS 0.95] These findings provide a strategic foundation, although long-term clearance warrants further investigation.\")\n",
    "]\n",
    "\n",
    "print(\"\\n=== ONNX RUNTIME INFERENCE DEMO ===\")\n",
    "for s in test_sentences:\n",
    "    enc = tokenizer(s, return_tensors=\"np\")\n",
    "    out = session.run([\"logits\"], {\"input_ids\": enc[\"input_ids\"], \"attention_mask\": enc[\"attention_mask\"]})[0]\n",
    "    pred_id = int(np.argmax(out, axis=-1)[0])\n",
    "    full_label = INV_LABEL_MAP[pred_id]\n",
    "    coarse_sec = full_label.split(\"_\")[0]\n",
    "    fine_role = \"_\".join(full_label.split(\"_\")[1:])\n",
    "    print(f\"\\nInput:  {s}\")\n",
    "    print(f\"  -> Coarse IMRAD: [{coarse_sec}]\")\n",
    "    print(f\"  -> Fine Role:    [{fine_role}]\")"
   ]
  }
 ],
 "metadata": {
  "accelerator": "GPU",
  "colab": {
   "provenance": []
  },
  "kernelspec": {
   "display_name": "Python 3",
   "language": "python",
   "name": "python3"
  },
  "language_info": {
   "name": "python",
   "version": "3.10.0"
  }
 },
 "nbformat": 4,
 "nbformat_minor": 0
}

output_path = "/Users/oscarlong/Documents/Codex/2026-09-27/volumes-game-onedrive-codelab-paper-qa/work/paper-qa-ui-macos/scripts/kaggle_distill_discourse_classifier.ipynb"
with open(output_path, "w", encoding="utf-8") as f:
    json.dump(notebook, f, indent=1, ensure_ascii=False)
print("Notebook generated successfully at", output_path)
