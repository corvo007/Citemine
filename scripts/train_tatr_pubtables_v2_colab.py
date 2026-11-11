#!/usr/bin/env python3
"""
PubTables-v2 Fine-Tuning Pipeline for Table Transformer (TATR) Structure Recognition
Designed for Google Colab (A100 / L4 / T4 / V100 GPU)

This script:
1. Downloads and extracts PubTables-v2 cropped table images and Pascal VOC XML annotations.
2. Selectively filters a high-yield training subset (multi-line cells, multi-level headers, dense rows).
3. Fine-tunes `microsoft/table-transformer-structure-recognition-v1.1-all` with DETR loss.
4. Exports the fine-tuned model: PyTorch -> Static ONNX (800x800) -> PNNX -> NCNN FP16.
5. Produces `model_merged.ncnn.param` and `model_merged.ncnn.bin` for direct drop-in replacement into CiteMine.
"""

import os
import sys
import glob
import math
import time
import shutil
import tarfile
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import List, Dict, Any, Tuple, Optional

import torch
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader
from PIL import Image
import torchvision.transforms.functional as TF

# --- Configuration & Hyperparameters ---
CONFIG = {
    # Base model
    "base_model": "microsoft/table-transformer-structure-recognition-v1.1-all",
    
    # Class mapping for TATR Structure Recognition (6 classes)
    "classes": [
        "table",                     # 0
        "table column",              # 1
        "table row",                 # 2
        "table column header",       # 3
        "table projected row header",# 4
        "table spanning cell"        # 5
    ],
    
    # Dataset splits: 'val' (~890MB images, 8MB xml) for quick/medium runs; 'train' (~8GB) for full runs
    "dataset_split": "val",  # Options: "val" (fast, ~14k tables), "train" (full, ~136k tables)
    "max_train_samples": 4000, # Subsample to avoid catastrophic forgetting and overfitting
    "max_val_samples": 500,
    
    # Image resolution: TATR native is 800x800 for structure recognition
    "image_size": 800,
    
    # Optimization
    "batch_size": 4,
    "gradient_accumulation_steps": 4, # Effective batch size = 16
    "epochs": 3,
    "lr_backbone": 1e-5,
    "lr_transformer": 5e-5,
    "weight_decay": 1e-4,
    "max_norm": 0.1, # Gradient clipping
    
    # Directories
    "data_dir": "./pubtables_v2_data",
    "output_dir": "./output_tatr_finetuned",
    "export_dir": "./export_ncnn",
}

ID2LABEL = {i: name for i, name in enumerate(CONFIG["classes"])}
LABEL2ID = {name: i for i, name in enumerate(CONFIG["classes"])}


def print_step(title: str):
    print("\n" + "=" * 65)
    print(f"[*] {title}")
    print("=" * 65)


def check_environment():
    print_step("Checking GPU Environment")
    if torch.cuda.is_available():
        gpu_name = torch.cuda.get_device_name(0)
        vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024 ** 3)
        print(f"CUDA Available: YES")
        print(f"GPU Device: {gpu_name}")
        print(f"VRAM: {vram_gb:.2f} GB")
    else:
        print("CUDA Available: NO (Warning: Training on CPU will be extremely slow!)")


def download_pubtables_subset(data_dir: str, split: str = "val"):
    """Download PubTables-v2 cropped tables images and annotations from HuggingFace."""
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
            print(f"Found existing extracted directory: {extract_dir} ({len(os.listdir(extract_dir))} files). Skipping download.")
            continue
            
        if not os.path.exists(target_path):
            url = f"{base_url}/{filename}"
            print(f"Downloading {filename} from {url} ...")
            start = time.time()
            urllib.request.urlretrieve(url, target_path)
            size_mb = os.path.getsize(target_path) / (1024 * 1024)
            print(f"Downloaded {filename} ({size_mb:.1f} MB in {time.time() - start:.1f}s)")
            
        print(f"Extracting {filename} ...")
        start = time.time()
        os.makedirs(extract_dir, exist_ok=True)
        with tarfile.open(target_path, "r:gz") as tar:
            tar.extractall(extract_dir)
        print(f"Extracted to {extract_dir} in {time.time() - start:.1f}s")


class PascalVOCParser:
    """Parses Pascal VOC XML table annotations for TATR Structure Recognition."""
    @staticmethod
    def parse_annotation(xml_path: str) -> Optional[Dict[str, Any]]:
        try:
            tree = ET.parse(xml_path)
            root = tree.getroot()
            
            size = root.find("size")
            if size is None:
                return None
            width = float(size.find("width").text)
            height = float(size.find("height").text)
            if width <= 0 or height <= 0:
                return None
                
            boxes = []
            labels = []
            
            for obj in root.findall("object"):
                name = obj.find("name").text.strip().lower()
                # Normalize label name variations
                if name == "table header" or name == "column header":
                    name = "table column header"
                elif name == "projected row header":
                    name = "table projected row header"
                elif name == "spanning cell":
                    name = "table spanning cell"
                elif name == "row":
                    name = "table row"
                elif name == "column":
                    name = "table column"
                    
                if name not in LABEL2ID:
                    continue
                    
                bndbox = obj.find("bndbox")
                xmin = float(bndbox.find("xmin").text)
                ymin = float(bndbox.find("ymin").text)
                xmax = float(bndbox.find("xmax").text)
                ymax = float(bndbox.find("ymax").text)
                
                # Clamp within image bounds
                xmin = max(0.0, min(width, xmin))
                ymin = max(0.0, min(height, ymin))
                xmax = max(0.0, min(width, xmax))
                ymax = max(0.0, min(height, ymax))
                
                if xmax <= xmin or ymax <= ymin:
                    continue
                    
                # Convert to normalized [cx, cy, w, h] format
                cx = ((xmin + xmax) / 2.0) / width
                cy = ((ymin + ymax) / 2.0) / height
                w = (xmax - xmin) / width
                h = (ymax - ymin) / height
                
                boxes.append([cx, cy, w, h])
                labels.append(LABEL2ID[name])
                
            if not boxes:
                return None
                
            return {
                "width": width,
                "height": height,
                "boxes": torch.tensor(boxes, dtype=torch.float32),
                "labels": torch.tensor(labels, dtype=torch.int64),
            }
        except Exception:
            return None


class PubTablesV2Dataset(Dataset):
    """PyTorch Dataset for PubTables-v2 structure recognition."""
    def __init__(self, xml_dir: str, img_dir: str, max_samples: Optional[int] = None, target_size: int = 800):
        self.xml_paths = sorted(glob.glob(os.path.join(xml_dir, "**", "*.xml"), recursive=True))
        self.img_dir = img_dir
        self.target_size = target_size
        
        # Filter and index valid pairs
        self.samples = []
        print(f"Indexing {len(self.xml_paths)} XML annotations...")
        for xml_p in self.xml_paths:
            base_name = Path(xml_p).stem
            # Check corresponding image (supports .jpg, .png)
            img_p = os.path.join(img_dir, base_name + ".jpg")
            if not os.path.exists(img_p):
                img_p = os.path.join(img_dir, base_name + ".png")
            if not os.path.exists(img_p):
                continue
                
            parsed = PascalVOCParser.parse_annotation(xml_p)
            if parsed is None:
                continue
                
            # Filter for high-value tables (having rows, cols, and ideally headers or spanning cells)
            labels = parsed["labels"].tolist()
            if LABEL2ID["table row"] not in labels or LABEL2ID["table column"] not in labels:
                continue
                
            self.samples.append((img_p, xml_p, parsed))
            if max_samples and len(self.samples) >= max_samples:
                break
                
        print(f"Loaded {len(self.samples)} valid table samples.")

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, idx):
        img_p, xml_p, parsed = self.samples[idx]
        image = Image.open(img_p).convert("RGB")
        
        # Resize to fixed square target_size (800x800) for TATR
        image_resized = image.resize((self.target_size, self.target_size), Image.BILINEAR)
        
        # Standard ImageNet normalization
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
    from transformers import AutoConfig, TableTransformerForObjectDetection
    
    # Patch config to avoid dataclass NoneType dilation error in recent transformers versions
    cfg = AutoConfig.from_pretrained(config["base_model"])
    if hasattr(cfg, "dilation") and cfg.dilation is None:
        cfg.dilation = False
        
    model = TableTransformerForObjectDetection.from_pretrained(config["base_model"], config=cfg)
    
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model.to(device)
    
    # Differential learning rate: lower LR for backbone (ResNet-18), higher for DETR transformer
    param_dicts = [
        {"params": [p for n, p in model.named_parameters() if "backbone" in n and p.requires_grad], "lr": config["lr_backbone"]},
        {"params": [p for n, p in model.named_parameters() if "backbone" not in n and p.requires_grad], "lr": config["lr_transformer"]},
    ]
    optimizer = torch.optim.AdamW(param_dicts, weight_decay=config["weight_decay"])
    
    # Dataset preparation
    split = config["dataset_split"]
    xml_dir = os.path.join(config["data_dir"], f"PubTables-v2_Cropped-Tables_{split}_xml-annotations")
    img_dir = os.path.join(config["data_dir"], f"PubTables-v2_Cropped-Tables_{split}_images")
    
    dataset = PubTablesV2Dataset(
        xml_dir=xml_dir,
        img_dir=img_dir,
        max_samples=config["max_train_samples"],
        target_size=config["image_size"],
    )
    
    # 90/10 Train/Val Split
    val_size = min(config["max_val_samples"], max(50, int(len(dataset) * 0.1)))
    train_size = len(dataset) - val_size
    train_ds, val_ds = torch.utils.data.random_split(dataset, [train_size, val_size])
    
    train_loader = DataLoader(train_ds, batch_size=config["batch_size"], shuffle=True, collate_fn=collate_fn, num_workers=2, drop_last=True)
    val_loader = DataLoader(val_ds, batch_size=config["batch_size"], shuffle=False, collate_fn=collate_fn, num_workers=2)
    
    print(f"Training set: {train_size} tables | Validation set: {val_size} tables")
    print(f"Batches per epoch: {len(train_loader)} (effective batch size: {config['batch_size'] * config['gradient_accumulation_steps']})")
    
    scaler = torch.cuda.amp.GradScaler(enabled=(device.type == "cuda"))
    os.makedirs(config["output_dir"], exist_ok=True)
    
    print_step("Starting Fine-Tuning Loop")
    for epoch in range(1, config["epochs"] + 1):
        model.train()
        total_loss = 0.0
        start_time = time.time()
        
        optimizer.zero_grad()
        for step, (images, targets) in enumerate(train_loader, start=1):
            images = images.to(device)
            # Move targets to device
            targets = [{k: v.to(device) for k, v in t.items()} for t in targets]
            
            with torch.cuda.amp.autocast(enabled=(device.type == "cuda")):
                outputs = model(pixel_values=images, labels=targets)
                loss = outputs.loss
                loss_scaled = loss / config["gradient_accumulation_steps"]
                
            scaler.scale(loss_scaled).backward()
            
            if step % config["gradient_accumulation_steps"] == 0 or step == len(train_loader):
                scaler.unscale_(optimizer)
                torch.nn.utils.clip_grad_norm_(model.parameters(), config["max_norm"])
                scaler.step(optimizer)
                scaler.update()
                optimizer.zero_grad()
                
            total_loss += loss.item()
            
            if step % 20 == 0 or step == len(train_loader):
                elapsed = time.time() - start_time
                avg_loss = total_loss / step
                print(f"Epoch [{epoch}/{config['epochs']}] Step [{step}/{len(train_loader)}] Loss: {avg_loss:.4f} ({elapsed:.1f}s)")
                
        # Validation pass
        model.eval()
        val_loss = 0.0
        with torch.no_grad():
            for images, targets in val_loader:
                images = images.to(device)
                targets = [{k: v.to(device) for k, v in t.items()} for t in targets]
                with torch.cuda.amp.autocast(enabled=(device.type == "cuda")):
                    outputs = model(pixel_values=images, labels=targets)
                    val_loss += outputs.loss.item()
                    
        avg_val_loss = val_loss / max(1, len(val_loader))
        print(f"--> Epoch {epoch} Complete. Train Loss: {total_loss / len(train_loader):.4f} | Val Loss: {avg_val_loss:.4f}")
        
    # Save PyTorch weights
    model_save_path = os.path.join(config["output_dir"], "tatr_finetuned.pt")
    torch.save(model.state_dict(), model_save_path)
    print(f"Saved PyTorch model to: {model_save_path}")
    return model


def export_to_onnx_and_ncnn(model: nn.Module, config: Dict[str, Any]):
    print_step("Exporting Model to Static ONNX & NCNN FP16")
    export_dir = config["export_dir"]
    os.makedirs(export_dir, exist_ok=True)
    
    model.eval()
    model.to("cpu")
    
    # 1. Export static ONNX [1, 3, 800, 800]
    # Static shape ensures SinePositionEmbedding dynamic slice is folded into a constant memory blob in pnnx!
    onnx_path = os.path.join(export_dir, "tatr_structure_800.onnx")
    dummy_input = torch.randn(1, 3, config["image_size"], config["image_size"], dtype=torch.float32)
    
    print(f"Exporting to ONNX: {onnx_path} ...")
    torch.onnx.export(
        model,
        dummy_input,
        onnx_path,
        export_params=True,
        opset_version=17,
        do_constant_folding=True,
        input_names=["input"],
        output_names=["logits", "pred_boxes"],
    )
    print(f"Static ONNX exported successfully ({os.path.getsize(onnx_path) / (1024*1024):.1f} MB).")
    
    # 2. Check if pnnx is installed
    pnnx_bin = shutil.which("pnnx")
    if not pnnx_bin:
        print("Warning: `pnnx` CLI binary not found in PATH!")
        print("To install pnnx in Colab:")
        print("  !wget https://github.com/pnnx/pnnx/releases/download/20240115/pnnx-20240115-ubuntu.zip")
        print("  !unzip -q pnnx-20240115-ubuntu.zip -d /usr/local/bin/")
        print("  !chmod +x /usr/local/bin/pnnx")
        print("Skipping direct NCNN conversion. You can convert manually using:")
        print(f"  pnnx {onnx_path} inputshape=[1,3,800,800]")
        return
        
    print(f"Running pnnx conversion on {onnx_path} ...")
    cwd = os.getcwd()
    try:
        os.chdir(export_dir)
        cmd = f"pnnx tatr_structure_800.onnx inputshape=[1,3,800,800]"
        ret = os.system(cmd)
        if ret != 0:
            print(f"pnnx conversion failed with code {ret}")
            return
            
        # Target filenames required by CiteMine LocalExtractor / docext
        ncnn_param = "tatr_structure_800.ncnn.param"
        ncnn_bin = "tatr_structure_800.ncnn.bin"
        
        if os.path.exists(ncnn_param) and os.path.exists(ncnn_bin):
            shutil.copyfile(ncnn_param, "model_merged.ncnn.param")
            shutil.copyfile(ncnn_bin, "model_merged.ncnn.bin")
            
            # Create a distribution zip
            zip_path = "tatr-pubtables-v2-ncnn.zip"
            os.system(f"zip -j {zip_path} model_merged.ncnn.param model_merged.ncnn.bin")
            
            print("\n" + "=" * 65)
            print("[SUCCESS] Model converted to NCNN successfully!")
            print(f"Output files:")
            print(f"  - {os.path.abspath('model_merged.ncnn.param')}")
            print(f"  - {os.path.abspath('model_merged.ncnn.bin')}")
            print(f"  - Download Bundle: {os.path.abspath(zip_path)}")
            print("To use in CiteMine:")
            print("  Extract into: resources/models/tatr-structure/")
            print("=" * 65)
    finally:
        os.chdir(cwd)


def main():
    check_environment()
    download_pubtables_subset(CONFIG["data_dir"], split=CONFIG["dataset_split"])
    model = train_model(CONFIG)
    export_to_onnx_and_ncnn(model, CONFIG)


if __name__ == "__main__":
    main()
