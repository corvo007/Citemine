#!/usr/bin/env python3
"""
PubTables-v2 Fine-Tuning Pipeline for Table Transformer (TATR) Structure Recognition
Configured for Kaggle GPU (T4 / P100)
"""

import os
import sys
import glob
import math
import time
import json
import shutil
import tarfile
import subprocess
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import List, Dict, Any, Tuple, Optional

# --- Install runtime dependencies if missing ---
def install_dependencies():
    print("[*] Checking runtime dependencies ...", flush=True)
    os.system("pip install -q 'transformers>=4.40.0' onnx onnxscript pillow")
    if not shutil.which("pnnx"):
        print("[*] Installing PNNX binary (v20261020 Linux) ...", flush=True)
        url = "https://github.com/pnnx/pnnx/releases/download/20261020/pnnx-20261020-linux.zip"
        os.system(f"wget -q -O /tmp/pnnx.zip {url}")
        os.system("rm -rf /tmp/pnnx_extract && mkdir -p /tmp/pnnx_extract && unzip -q -o /tmp/pnnx.zip -d /tmp/pnnx_extract/")
        binaries = glob.glob("/tmp/pnnx_extract/**/pnnx", recursive=True)
        executable = None
        for b in binaries:
            if os.path.isfile(b) and not b.endswith(".zip"):
                executable = b
                break
        if executable:
            os.system(f"chmod +x {executable}")
            os.system(f"cp {executable} /usr/local/bin/pnnx")
            os.system(f"cp {executable} /usr/bin/pnnx 2>/dev/null || true")
    pnnx_path = shutil.which("pnnx")
    print(f"[*] PNNX binary: {pnnx_path}", flush=True)
    if not pnnx_path:
        print("[WARNING] pnnx not found in PATH!", flush=True)
    print("[*] Dependencies ready.", flush=True)

install_dependencies()

import torch
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader
from PIL import Image
import torchvision.transforms.functional as TF
from transformers.utils import cached_file
from transformers import TableTransformerConfig, TableTransformerForObjectDetection

# --- Configuration & Hyperparameters ---
CONFIG = {
    "base_model": "microsoft/table-transformer-structure-recognition-v1.1-all",
    "classes": [
        "table",                      # 0
        "table column",               # 1
        "table row",                  # 2
        "table column header",        # 3
        "table projected row header", # 4
        "table spanning cell"         # 5
    ],
    "dataset_split": "val",  # Uses ~14k tables subset (~890MB) for efficient 1-pass tuning on T4
    "max_train_samples": 3000,
    "max_val_samples": 300,
    "image_size": 800,
    "batch_size": 4,
    "gradient_accumulation_steps": 4, # Effective batch size = 16
    "epochs": 3,                      # 3 epochs for optimal convergence and stability
    "lr_backbone": 1e-5,
    "lr_transformer": 5e-5,
    "weight_decay": 1e-4,
    "max_norm": 0.1,
    "data_dir": "/kaggle/working/data",
    "output_dir": "/kaggle/working/output",
}

ID2LABEL = {i: name for i, name in enumerate(CONFIG["classes"])}
LABEL2ID = {name: i for i, name in enumerate(CONFIG["classes"])}


def print_step(title: str):
    print("\n" + "=" * 65)
    print(f"[*] {title}")
    print("=" * 65, flush=True)


def check_gpu():
    print_step("Hardware & GPU Status")
    if torch.cuda.is_available():
        gpu_name = torch.cuda.get_device_name(0)
        vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024 ** 3)
        print(f"GPU: {gpu_name} ({vram_gb:.2f} GB VRAM)", flush=True)
    else:
        print("Warning: Running on CPU without GPU acceleration!", flush=True)


def download_pubtables(data_dir: str, split: str = "val"):
    print_step(f"Downloading PubTables-v2 ({split} set)")
    os.makedirs(data_dir, exist_ok=True)
    base_url = "https://huggingface.co/datasets/kensho/PubTables-v2/resolve/main"
    files = [
        f"PubTables-v2_Cropped-Tables_{split}_xml-annotations.tar.gz",
        f"PubTables-v2_Cropped-Tables_{split}_images.tar.gz",
    ]
    for filename in files:
        target_path = os.path.join(data_dir, filename)
        extract_dir = os.path.join(data_dir, filename.replace(".tar.gz", ""))
        if os.path.exists(extract_dir) and len(os.listdir(extract_dir)) > 0:
            print(f"Directory exists: {extract_dir}. Skipping download.", flush=True)
            continue
        if not os.path.exists(target_path):
            print(f"Downloading {filename} ...", flush=True)
            start = time.time()
            urllib.request.urlretrieve(f"{base_url}/{filename}", target_path)
            print(f"Downloaded {filename} ({os.path.getsize(target_path)/(1024*1024):.1f} MB in {time.time()-start:.1f}s)", flush=True)
        print(f"Extracting {filename} ...", flush=True)
        start = time.time()
        os.makedirs(extract_dir, exist_ok=True)
        with tarfile.open(target_path, "r:gz") as tar:
            tar.extractall(extract_dir)
        print(f"Extracted {filename} in {time.time()-start:.1f}s", flush=True)


class PascalVOCParser:
    @staticmethod
    def parse_annotation(xml_path: str) -> Optional[Dict[str, Any]]:
        try:
            tree = ET.parse(xml_path)
            root = tree.getroot()
            size = root.find("size")
            if size is None: return None
            width = float(size.find("width").text)
            height = float(size.find("height").text)
            if width <= 0 or height <= 0: return None
            boxes, labels = [], []
            for obj in root.findall("object"):
                name_el = obj.find("name")
                if name_el is None or not name_el.text: continue
                name = name_el.text.strip().lower()
                if name in ("table header", "column header"): name = "table column header"
                elif name == "projected row header": name = "table projected row header"
                elif name == "spanning cell": name = "table spanning cell"
                elif name == "row": name = "table row"
                elif name == "column": name = "table column"
                if name not in LABEL2ID: continue
                bndbox = obj.find("bndbox")
                if bndbox is None: continue
                xmin = max(0.0, min(width, float(bndbox.find("xmin").text)))
                ymin = max(0.0, min(height, float(bndbox.find("ymin").text)))
                xmax = max(0.0, min(width, float(bndbox.find("xmax").text)))
                ymax = max(0.0, min(height, float(bndbox.find("ymax").text)))
                if xmax <= xmin or ymax <= ymin: continue
                cx = ((xmin + xmax) / 2.0) / width
                cy = ((ymin + ymax) / 2.0) / height
                w = (xmax - xmin) / width
                h = (ymax - ymin) / height
                boxes.append([cx, cy, w, h])
                labels.append(LABEL2ID[name])
            if not boxes: return None
            return {
                "width": width, "height": height,
                "boxes": torch.tensor(boxes, dtype=torch.float32),
                "labels": torch.tensor(labels, dtype=torch.int64),
            }
        except Exception:
            return None


class PubTablesV2Dataset(Dataset):
    def __init__(self, data_dir: str, max_samples: Optional[int] = None, target_size: int = 800):
        print_step("Scanning and Indexing Dataset")
        print(f"Searching for XML and Image files in {data_dir} ...", flush=True)
        xml_files = sorted(glob.glob(os.path.join(data_dir, "**", "*.xml"), recursive=True))
        img_files = (
            glob.glob(os.path.join(data_dir, "**", "*.jpg"), recursive=True) +
            glob.glob(os.path.join(data_dir, "**", "*.png"), recursive=True) +
            glob.glob(os.path.join(data_dir, "**", "*.jpeg"), recursive=True)
        )
        print(f"Found {len(xml_files)} XML annotations and {len(img_files)} images.", flush=True)

        img_map = {Path(p).stem: p for p in img_files}
        self.target_size = target_size
        self.samples = []
        
        for xml_p in xml_files:
            stem = Path(xml_p).stem
            if stem not in img_map:
                continue
            parsed = PascalVOCParser.parse_annotation(xml_p)
            if parsed is None:
                continue
            labels = parsed["labels"].tolist()
            # Require at least one row and one column
            if LABEL2ID["table row"] not in labels or LABEL2ID["table column"] not in labels:
                continue
            self.samples.append((img_map[stem], xml_p, parsed))
            if max_samples and len(self.samples) >= max_samples:
                break
            if len(self.samples) % 500 == 0:
                print(f"  Indexed {len(self.samples)} valid samples ...", flush=True)
        print(f"Total valid samples loaded: {len(self.samples)}", flush=True)

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, idx):
        img_p, xml_p, parsed = self.samples[idx]
        image = Image.open(img_p).convert("RGB")
        image_resized = image.resize((self.target_size, self.target_size), Image.BILINEAR)
        tensor = TF.to_tensor(image_resized)
        tensor = TF.normalize(tensor, mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225])
        target = {
            "boxes": parsed["boxes"],
            "class_labels": parsed["labels"],
            "orig_size": torch.tensor([parsed["height"], parsed["width"]], dtype=torch.int64),
            "size": torch.tensor([self.target_size, self.target_size], dtype=torch.int64),
        }
        return tensor, target


def collate_fn(batch):
    images = torch.stack([b[0] for b in batch], dim=0)
    targets = [b[1] for b in batch]
    return images, targets


def train_model(config: Dict[str, Any]):
    print_step("Loading Model & Setting Up Optimizer")
    
    # Load raw config dict and patch dilation=False to fix dataclass validation error
    cfg_file = cached_file(config["base_model"], "config.json")
    with open(cfg_file) as f:
        cfg_dict = json.load(f)
    cfg_dict["dilation"] = False
    cfg = TableTransformerConfig.from_dict(cfg_dict)
    
    model = TableTransformerForObjectDetection.from_pretrained(config["base_model"], config=cfg)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model.to(device)

    param_dicts = [
        {"params": [p for n, p in model.named_parameters() if "backbone" in n and p.requires_grad], "lr": config["lr_backbone"]},
        {"params": [p for n, p in model.named_parameters() if "backbone" not in n and p.requires_grad], "lr": config["lr_transformer"]},
    ]
    optimizer = torch.optim.AdamW(param_dicts, weight_decay=config["weight_decay"])

    total_needed = config["max_train_samples"] + config["max_val_samples"]
    dataset = PubTablesV2Dataset(config["data_dir"], max_samples=total_needed, target_size=config["image_size"])

    val_size = min(config["max_val_samples"], max(20, int(len(dataset) * 0.1)))
    train_size = len(dataset) - val_size
    if train_size <= 0:
        raise ValueError(f"Insufficient samples: total {len(dataset)}, val {val_size}")

    train_ds, val_ds = torch.utils.data.random_split(dataset, [train_size, val_size])

    train_loader = DataLoader(train_ds, batch_size=config["batch_size"], shuffle=True, collate_fn=collate_fn, num_workers=2, drop_last=True)
    val_loader = DataLoader(val_ds, batch_size=config["batch_size"], shuffle=False, collate_fn=collate_fn, num_workers=2)

    print(f"Training tables: {train_size} | Validation tables: {val_size}", flush=True)
    scaler = torch.amp.GradScaler("cuda", enabled=(device.type == "cuda"))
    os.makedirs(config["output_dir"], exist_ok=True)

    print_step("Starting Fine-Tuning Loop")
    for epoch in range(1, config["epochs"] + 1):
        model.train()
        total_loss = 0.0
        start_time = time.time()
        optimizer.zero_grad()
        for step, (images, targets) in enumerate(train_loader, start=1):
            images = images.to(device)
            targets = [{k: v.to(device) for k, v in t.items()} for t in targets]
            with torch.amp.autocast("cuda", enabled=(device.type == "cuda")):
                outputs = model(pixel_values=images, labels=targets)
                loss = outputs.loss / config["gradient_accumulation_steps"]
            scaler.scale(loss).backward()
            if step % config["gradient_accumulation_steps"] == 0 or step == len(train_loader):
                scaler.unscale_(optimizer)
                torch.nn.utils.clip_grad_norm_(model.parameters(), config["max_norm"])
                scaler.step(optimizer)
                scaler.update()
                optimizer.zero_grad()
            total_loss += outputs.loss.item()
            if step % 25 == 0 or step == len(train_loader):
                print(f"Epoch [{epoch}/{config['epochs']}] Step [{step}/{len(train_loader)}] Loss: {total_loss/step:.4f} ({time.time()-start_time:.1f}s)", flush=True)

        model.eval()
        val_loss = 0.0
        with torch.no_grad():
            for images, targets in val_loader:
                images = images.to(device)
                targets = [{k: v.to(device) for k, v in t.items()} for t in targets]
                with torch.amp.autocast("cuda", enabled=(device.type == "cuda")):
                    outputs = model(pixel_values=images, labels=targets)
                    val_loss += outputs.loss.item()
        print(f"--> Epoch {epoch} Done. Train Loss: {total_loss/len(train_loader):.4f} | Val Loss: {val_loss/max(1, len(val_loader)):.4f}", flush=True)

    torch.save(model.state_dict(), os.path.join(config["output_dir"], "tatr_finetuned.pt"))
    return model


def export_ncnn(model: nn.Module, config: Dict[str, Any]):
    print_step("Exporting to Static ONNX & NCNN FP16")
    output_dir = "/kaggle/working"
    os.makedirs(output_dir, exist_ok=True)
    model.eval()
    model.to("cpu")

    class ModelExportWrapper(nn.Module):
        def __init__(self, m):
            super().__init__()
            self.m = m
        def forward(self, x):
            out = self.m(pixel_values=x)
            return out.logits, out.pred_boxes

    wrapper = ModelExportWrapper(model)
    wrapper.eval()

    onnx_path = os.path.join(output_dir, "tatr_structure_800.onnx")
    dummy_input = torch.randn(1, 3, config["image_size"], config["image_size"], dtype=torch.float32)
    print(f"Exporting static ONNX to {onnx_path} ...", flush=True)
    try:
        torch.onnx.export(
            wrapper,
            dummy_input,
            onnx_path,
            export_params=True,
            opset_version=17,
            do_constant_folding=True,
            input_names=["in0"],
            output_names=["out0", "out1"],
            dynamo=False,
        )
    except TypeError:
        torch.onnx.export(
            wrapper,
            dummy_input,
            onnx_path,
            export_params=True,
            opset_version=17,
            do_constant_folding=True,
            input_names=["in0"],
            output_names=["out0", "out1"],
        )
    print(f"ONNX exported ({os.path.getsize(onnx_path)/(1024*1024):.1f} MB)", flush=True)

    cwd = os.getcwd()
    os.chdir(output_dir)
    try:
        pnnx_cmd = "pnnx tatr_structure_800.onnx inputshape=[1,3,800,800]"
        print(f"[*] Running: {pnnx_cmd} ...", flush=True)
        res = subprocess.run(pnnx_cmd, shell=True, capture_output=True, text=True)
        print("--- PNNX STDOUT ---")
        print(res.stdout)
        print("--- PNNX STDERR ---")
        print(res.stderr)
        print(f"--- PNNX Exit Code: {res.returncode} ---", flush=True)

        if os.path.exists("tatr_structure_800.ncnn.param") and os.path.exists("tatr_structure_800.ncnn.bin"):
            shutil.copyfile("tatr_structure_800.ncnn.param", "model_merged.ncnn.param")
            shutil.copyfile("tatr_structure_800.ncnn.bin", "model_merged.ncnn.bin")
            zip_cmd = "zip -j tatr-pubtables-v2-ncnn.zip model_merged.ncnn.param model_merged.ncnn.bin"
            subprocess.run(zip_cmd, shell=True, check=True)
            print("[SUCCESS] Exported `model_merged.ncnn.param`, `model_merged.ncnn.bin` and `tatr-pubtables-v2-ncnn.zip` successfully!", flush=True)
            print(f"  model_merged.ncnn.param size: {os.path.getsize('model_merged.ncnn.param')} bytes")
            print(f"  model_merged.ncnn.bin size: {os.path.getsize('model_merged.ncnn.bin') / (1024*1024):.2f} MB")
            print(f"  tatr-pubtables-v2-ncnn.zip size: {os.path.getsize('tatr-pubtables-v2-ncnn.zip') / (1024*1024):.2f} MB")
        else:
            print("ERROR: Expected NCNN param or bin files not found!", flush=True)
    finally:
        os.chdir(cwd)


def main():
    check_gpu()
    download_pubtables(CONFIG["data_dir"], split=CONFIG["dataset_split"])
    model = train_model(CONFIG)
    export_ncnn(model, CONFIG)
    print("\n[ALL COMPLETE] Output artifacts are in /kaggle/working/")


if __name__ == "__main__":
    main()
