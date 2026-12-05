#!/usr/bin/env python3
"""Fine-tune the table structure model (TATR v1.1-all) on selected PubTables-v2 tables; runs as a Kaggle GPU script.

Protocol: docs/reports/2026-11-11-tatr-pub-evaluation-and-pubtables-v2.md §10.
Samples are drawn at random within three groups read from the annotations (multi-line cells, complex headers,
the rest), tables of the 300 benchmark papers are left out, and long tables with wrapped cells are cropped to
their first rows, so that the small tables the model learns from are the kind the extractor meets.
Writes /kaggle/working/<candidate>/tatr_structure.onnx (static [1,3,800,800], weights stored as float16 and
cast to float32 at load, as the app's tatr_structure.onnx is stored) for ft, ft-e2 and wise50.
"""
import glob
import json
import os
import random
import re
import shutil
import sys
import tarfile
import time
import traceback
import urllib.request
import xml.etree.ElementTree as ET

SEED = 20261114
CONFIG = {
    "base_model": "microsoft/table-transformer-structure-recognition-v1.1-all",
    "split": "train",
    "train_samples": 6000,
    "val_samples": 300,
    "group_shares": {"multiline": 0.5, "header": 0.25, "rest": 0.25},
    "multiline_ratio": 1.6,  # a row this many times the table's 10th-percentile row height holds wrapped text
    "multiline_share": 0.25,
    "crop_min_body_rows": 8,
    "crop_probability": 0.6,
    "crop_rows": (3, 15),
    "image_size": 800,
    "batch_size": 4,
    "accumulate": 4,
    "epochs": 4,
    "lr_backbone": 1e-5,
    "lr_transformer": 5e-5,
    "weight_decay": 1e-4,
    "max_norm": 0.1,
    "data_dir": "/kaggle/temp/pubtables",
    "output_dir": "/kaggle/working",
}
CLASSES = ["table", "table column", "table row", "table column header", "table projected row header", "table spanning cell"]
LABEL = {name: i for i, name in enumerate(CLASSES)}
ALIASES = {
    "table header": "table column header",
    "column header": "table column header",
    "projected row header": "table projected row header",
    "spanning cell": "table spanning cell",
    "row": "table row",
    "column": "table column",
}
# PMC ids of the 300 benchmark papers (work/layout-eval/sample.json): their tables never enter training.
BENCHMARK_IDS = set("145543 145547 145552 1402210 1435346 1477856 1802020 1936269 2022647 2109266 2115183 2116089 2128491 2140293 2140320 2149344 2180209 2211877 2213035 2218904 2219207 2274991 2538492 2631863 2685729 2758204 2765083 2770666 2857310 2865353 2935114 2974164 2975971 3064844 3109398 3167120 3200003 3222929 3237344 3327310 3335140 3352424 3415074 3459163 3496913 3560503 3704243 3884545 3936140 3981369 4040393 4058119 4076324 4252669 4257892 4291444 4303892 4309355 4352614 4397453 4455781 4615537 4671700 4676348 4678315 4685760 4741751 4781690 4792201 4808015 4843718 4915787 4944603 4955929 5103241 5153245 5181660 5544415 5585089 5657941 5683838 5754513 5769557 5771046 5784372 5850218 5936903 5949520 5992533 5995711 6130580 6141554 6166104 6227734 6235428 6235429 6238888 6243507 6284760 6294977 6416009 6441912 6448685 6495232 6547320 6547344 6558139 6568146 6620554 6620560 6663058 6671522 6698126 6698145 6712341 6715575 6731095 6753536 6755404 6779117 6781988 6799977 6805122 6826168 6826170 6890362 6932742 6953233 7022213 7027145 7094276 7176652 7189053 7211180 7254424 7255341 7273290 7297402 7329339 7430060 7434780 7458854 7505272 7575381 7666848 7670095 7679996 7735224 7771868 7781127 7789062 7801753 7817877 7820163 7838743 7908869 7936269 8024808 8035057 8107727 8132478 8139582 8218681 8392877 8409197 8483239 8583287 8649553 8671953 8691883 8729299 8831395 8884847 8896744 8961708 8963880 9045463 9055287 9060245 9060250 9060256 9069443 9077451 9097853 9241637 9265664 9320836 9335265 9379932 9519153 9527022 9533354 9539380 9583321 9735138 9742115 9793866 9844530 9855663 9941302 9949381 9987694 10124661 10125401 10183810 10207920 10207958 10275647 10317026 10323550 10351958 10429861 10466112 10494698 10541499 10611939 10611950 10617338 10643018 10643020 10699382 10731416 10790168 10810149 10909085 10943505 10956628 11000480 11025482 11031015 11056083 11079329 11208838 11216270 11229392 11259434 11285331 11298400 11311133 11322094 11339567 11340870 11417171 11419680 11448941 11449009 11493433 11623263 11653024 11681293 11843160 11855046 11880676 11988254 11991738 11996910 12093569 12134812 12151016 12172163 12173371 12173397 12182759 12186165 12193821 12243846 12257379 12290783 12321191 12324040 12332732 12370340 12397092 12495410 12551485 12558853 12573827 12591728 12600036 12615908 12623240 12623268 12633772 12636404 12636451 12704101 12707080 12814921 12895139 13007702 13048238 13143355 13159971 13225709 13329856 13340524 13372334 13394261 13394271 13394967".split())


def log(message):
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)


def install():
    os.system("pip install -q 'transformers>=4.40.0' onnx onnxscript pillow")


def store_weights_fp16(path):
    """Keep large float32 initializers as float16 plus a Cast: half the file, float32 arithmetic (the fp16
    graph conversions of 12-01 lost one box in 538 or did not load)."""
    import numpy as np
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    model = onnx.load(path)
    graph = model.graph
    halves, casts = [], []
    for init in list(graph.initializer):
        if init.data_type == TensorProto.FLOAT and int(np.prod(init.dims)) >= 1024:
            half = numpy_helper.from_array(numpy_helper.to_array(init).astype(np.float16), init.name + "_fp16")
            halves.append(half)
            casts.append(helper.make_node("Cast", [half.name], [init.name], to=TensorProto.FLOAT, name=init.name + "_cast"))
            graph.initializer.remove(init)
    graph.initializer.extend(halves)
    for cast in reversed(casts):
        graph.node.insert(0, cast)
    onnx.checker.check_model(model)
    onnx.save(model, path)


def download(data_dir, split):
    os.makedirs(data_dir, exist_ok=True)
    base = "https://huggingface.co/datasets/kensho/PubTables-v2/resolve/main"
    for name in (f"PubTables-v2_Cropped-Tables_{split}_xml-annotations.tar.gz", f"PubTables-v2_Cropped-Tables_{split}_images.tar.gz"):
        archive = os.path.join(data_dir, name)
        target = archive[: -len(".tar.gz")]
        if os.path.isdir(target) and os.listdir(target):
            continue
        for attempt in range(1, 4):  # bounded: three tries, then fail the run
            try:
                started = time.time()
                urllib.request.urlretrieve(f"{base}/{name}", archive)
                log(f"downloaded {name}: {os.path.getsize(archive) / 2**20:.0f} MB in {time.time() - started:.0f}s")
                break
            except Exception as error:
                log(f"download {name} failed (attempt {attempt}/3): {error}")
                if attempt == 3:
                    raise
                time.sleep(20)
        os.makedirs(target, exist_ok=True)
        with tarfile.open(archive, "r:gz") as tar:
            tar.extractall(target)
        os.remove(archive)
        log(f"extracted {name}")


def parse(xml_path):
    """Image size and absolute boxes [xmin, ymin, xmax, ymax] with class ids; None when unusable."""
    try:
        root = ET.parse(xml_path).getroot()
        size = root.find("size")
        width, height = float(size.find("width").text), float(size.find("height").text)
    except Exception:
        return None
    if width <= 0 or height <= 0:
        return None
    boxes, labels = [], []
    for obj in root.findall("object"):
        name = (obj.findtext("name") or "").strip().lower()
        name = ALIASES.get(name, name)
        box = obj.find("bndbox")
        if name not in LABEL or box is None:
            continue
        try:
            xmin, ymin, xmax, ymax = (float(box.findtext(k)) for k in ("xmin", "ymin", "xmax", "ymax"))
        except (TypeError, ValueError):
            continue
        xmin, xmax = max(0.0, min(width, xmin)), max(0.0, min(width, xmax))
        ymin, ymax = max(0.0, min(height, ymin)), max(0.0, min(height, ymax))
        if xmax - xmin < 1 or ymax - ymin < 1:
            continue
        boxes.append([xmin, ymin, xmax, ymax])
        labels.append(LABEL[name])
    if LABEL["table row"] not in labels or LABEL["table column"] not in labels:
        return None
    return {"width": width, "height": height, "boxes": boxes, "labels": labels}


def describe(sample):
    """Header bottom, body rows (top to bottom) and the group the table belongs to."""
    boxes, labels = sample["boxes"], sample["labels"]
    rows = sorted((b for b, l in zip(boxes, labels) if l == LABEL["table row"]), key=lambda b: b[1])
    headers = [b for b, l in zip(boxes, labels) if l == LABEL["table column header"]]
    spans = sum(1 for l in labels if l == LABEL["table spanning cell"])
    header_bottom = max((b[3] for b in headers), default=None)
    in_header = lambda b: header_bottom is not None and (b[1] + b[3]) / 2 < header_bottom
    body = [b for b in rows if not in_header(b)]
    header_rows = len(rows) - len(body)
    heights = sorted(b[3] - b[1] for b in body)
    multiline = 0.0
    if len(heights) >= 3:
        base = heights[int(0.1 * (len(heights) - 1))]
        multiline = sum(h >= CONFIG["multiline_ratio"] * base for h in heights) / len(heights)
    group = "multiline" if multiline >= CONFIG["multiline_share"] else "header" if header_rows >= 2 or spans >= 3 else "rest"
    sample.update(body=body, rows=len(rows), group=group, multiline=multiline)
    return sample


def index(data_dir):
    xmls = sorted(glob.glob(os.path.join(data_dir, "**", "*.xml"), recursive=True))
    images = {os.path.splitext(os.path.basename(p))[0]: p for ext in ("jpg", "jpeg", "png") for p in glob.glob(os.path.join(data_dir, "**", f"*.{ext}"), recursive=True)}
    log(f"{len(xmls)} annotations, {len(images)} images")
    samples, benchmark, unusable = [], 0, 0
    for i, xml_path in enumerate(xmls):
        stem = os.path.splitext(os.path.basename(xml_path))[0]
        pmc = re.search(r"PMC(\d+)", stem)
        if pmc and pmc.group(1) in BENCHMARK_IDS:
            benchmark += 1
            continue
        sample = parse(xml_path) if stem in images else None
        if sample is None:
            unusable += 1
            continue
        sample["image"] = images[stem]
        samples.append(describe(sample))
        if (i + 1) % 20000 == 0:
            log(f"indexed {i + 1}/{len(xmls)}")
    log(f"usable {len(samples)}; left out: benchmark papers {benchmark}, unusable {unusable}")
    row_counts = sorted(s["rows"] for s in samples)
    pick = lambda q: row_counts[int(q * (len(row_counts) - 1))]
    log(f"rows per table: p10 {pick(0.1)}, median {pick(0.5)}, p90 {pick(0.9)}; tables with <= 20 rows: {sum(r <= 20 for r in row_counts) / len(row_counts):.1%}")
    for group in CONFIG["group_shares"]:
        log(f"group {group}: {sum(s['group'] == group for s in samples)} tables")
    return samples


def select(samples):
    rng = random.Random(SEED)
    pools = {group: [s for s in samples if s["group"] == group] for group in CONFIG["group_shares"]}
    for pool in pools.values():
        rng.shuffle(pool)
    validation = [pools[group].pop() for group in CONFIG["group_shares"] for _ in range(min(CONFIG["val_samples"] // 3, len(pools[group]) // 10))]
    chosen, missing = [], 0
    for group, share in CONFIG["group_shares"].items():
        want = int(CONFIG["train_samples"] * share)
        take = pools[group][:want]
        pools[group] = pools[group][want:]
        missing += want - len(take)
        chosen += take
        log(f"training group {group}: wanted {want}, took {len(take)}")
    if missing:
        spare = pools["rest"][:missing] + pools["header"][: max(0, missing - len(pools["rest"]))]
        chosen += spare[:missing]
        log(f"shortfall {missing} filled with {len(spare[:missing])} other tables")
    rng.shuffle(chosen)
    log(f"training tables {len(chosen)}, validation tables {len(validation)}")
    return chosen, validation


def crop_rows(sample, image, rng):
    """Keep the header and the first few body rows; everything below is cut and the boxes follow."""
    body = sample["body"]
    low, high = CONFIG["crop_rows"]
    keep = rng.randint(low, min(high, len(body) - 1))
    cut = body[keep - 1][3]
    table_top = min((b[1] for b, l in zip(sample["boxes"], sample["labels"]) if l == LABEL["table"]), default=0.0)
    height = int(round(cut + max(2.0, table_top)))
    from PIL import Image

    canvas = Image.new("RGB", (image.width, height), (255, 255, 255))
    canvas.paste(image.crop((0, 0, image.width, int(round(cut)))), (0, 0))
    boxes, labels = [], []
    for (xmin, ymin, xmax, ymax), label in zip(sample["boxes"], sample["labels"]):
        if label == LABEL["table row"] and ymax > cut + 1:
            continue
        ymax = min(ymax, cut)
        if ymax - ymin < 2:
            continue
        boxes.append([xmin, ymin, xmax, ymax])
        labels.append(label)
    return canvas, boxes, labels, float(height)


def main():
    install()
    import torch
    import torchvision.transforms.functional as TF
    from PIL import Image
    from torch.utils.data import DataLoader, Dataset
    from transformers import TableTransformerConfig, TableTransformerForObjectDetection
    from transformers.utils import cached_file

    torch.manual_seed(SEED)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    log(f"device {device}" + (f" ({torch.cuda.get_device_name(0)})" if device.type == "cuda" else ""))
    if device.type != "cuda":
        raise RuntimeError("no GPU: refusing to train on CPU")

    download(CONFIG["data_dir"], CONFIG["split"])
    train_samples, val_samples = select(index(CONFIG["data_dir"]))

    class Tables(Dataset):
        def __init__(self, samples, augment):
            self.samples, self.augment, self.rng = samples, augment, random.Random(SEED)

        def __len__(self):
            return len(self.samples)

        def __getitem__(self, i):
            sample = self.samples[i]
            image = Image.open(sample["image"]).convert("RGB")
            boxes, labels, width, height = sample["boxes"], sample["labels"], sample["width"], sample["height"]
            # Only tables with wrapped cells are cropped: crops of one-line-per-row tables taught the model
            # that a small table has a row per text line (first attempt, report §10).
            if self.augment and sample["group"] == "multiline" and len(sample["body"]) >= CONFIG["crop_min_body_rows"] and self.rng.random() < CONFIG["crop_probability"]:
                image, boxes, labels, height = crop_rows(sample, image, self.rng)
            size = CONFIG["image_size"]
            tensor = TF.normalize(TF.to_tensor(image.resize((size, size), Image.BILINEAR)), [0.485, 0.456, 0.406], [0.229, 0.224, 0.225])
            normalized = [[(b[0] + b[2]) / 2 / width, (b[1] + b[3]) / 2 / height, (b[2] - b[0]) / width, (b[3] - b[1]) / height] for b in boxes]
            return tensor, {"boxes": torch.tensor(normalized, dtype=torch.float32).clamp(0, 1), "class_labels": torch.tensor(labels, dtype=torch.int64)}

    collate = lambda batch: (torch.stack([b[0] for b in batch]), [b[1] for b in batch])
    worker_seed = lambda worker: torch.utils.data.get_worker_info().dataset.rng.seed(SEED + worker)
    train_loader = DataLoader(Tables(train_samples, True), batch_size=CONFIG["batch_size"], shuffle=True, collate_fn=collate, num_workers=2, drop_last=True, worker_init_fn=worker_seed)
    val_loader = DataLoader(Tables(val_samples, False), batch_size=CONFIG["batch_size"], shuffle=False, collate_fn=collate, num_workers=2)

    config = json.load(open(cached_file(CONFIG["base_model"], "config.json")))
    config["dilation"] = False
    model = TableTransformerForObjectDetection.from_pretrained(CONFIG["base_model"], config=TableTransformerConfig.from_dict(config))
    base_state = {k: v.detach().clone() for k, v in model.state_dict().items()}
    model.to(device)
    optimizer = torch.optim.AdamW(
        [
            {"params": [p for n, p in model.named_parameters() if "backbone" in n and p.requires_grad], "lr": CONFIG["lr_backbone"]},
            {"params": [p for n, p in model.named_parameters() if "backbone" not in n and p.requires_grad], "lr": CONFIG["lr_transformer"]},
        ],
        weight_decay=CONFIG["weight_decay"],
    )
    scaler = torch.amp.GradScaler("cuda")

    def validation_loss():
        model.eval()
        total = 0.0
        with torch.no_grad():
            for images, targets in val_loader:
                targets = [{k: v.to(device) for k, v in t.items()} for t in targets]
                with torch.amp.autocast("cuda"):
                    total += model(pixel_values=images.to(device), labels=targets).loss.item()
        return total / max(1, len(val_loader))

    log(f"validation loss before training: {validation_loss():.4f}")
    candidates = {}
    for epoch in range(1, CONFIG["epochs"] + 1):
        model.train()
        total, started = 0.0, time.time()
        optimizer.zero_grad()
        for step, (images, targets) in enumerate(train_loader, start=1):
            targets = [{k: v.to(device) for k, v in t.items()} for t in targets]
            with torch.amp.autocast("cuda"):
                loss = model(pixel_values=images.to(device), labels=targets).loss
            scaler.scale(loss / CONFIG["accumulate"]).backward()
            if step % CONFIG["accumulate"] == 0 or step == len(train_loader):
                scaler.unscale_(optimizer)
                torch.nn.utils.clip_grad_norm_(model.parameters(), CONFIG["max_norm"])
                scaler.step(optimizer)
                scaler.update()
                optimizer.zero_grad()
            total += loss.item()
            if step % 150 == 0:
                log(f"epoch {epoch} step {step}/{len(train_loader)} loss {total / step:.4f} ({time.time() - started:.0f}s)")
        log(f"epoch {epoch} done: train loss {total / len(train_loader):.4f}, validation loss {validation_loss():.4f}")
        if epoch == 2:
            candidates["ft-e2"] = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
    final = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
    candidates["ft"] = final
    candidates["wise50"] = {k: (0.5 * final[k] + 0.5 * base_state[k]) if final[k].is_floating_point() else final[k] for k in final}

    class Export(torch.nn.Module):
        def __init__(self, inner):
            super().__init__()
            self.inner = inner

        def forward(self, x):
            out = self.inner(pixel_values=x)
            return out.logits, out.pred_boxes

    model.to("cpu")
    for name, state in candidates.items():
        model.load_state_dict(state)
        model.eval()
        work = f"/tmp/export-{name}"
        shutil.rmtree(work, ignore_errors=True)
        os.makedirs(work)
        size = CONFIG["image_size"]
        export = dict(export_params=True, opset_version=17, do_constant_folding=True, input_names=["in0"], output_names=["out0", "out1"])
        try:
            torch.onnx.export(Export(model).eval(), torch.randn(1, 3, size, size), f"{work}/tatr.onnx", dynamo=False, **export)
        except TypeError:  # older torch has no dynamo switch and exports the same graph
            torch.onnx.export(Export(model).eval(), torch.randn(1, 3, size, size), f"{work}/tatr.onnx", **export)
        store_weights_fp16(f"{work}/tatr.onnx")
        target = os.path.join(CONFIG["output_dir"], name)
        os.makedirs(target, exist_ok=True)
        shutil.copyfile(f"{work}/tatr.onnx", f"{target}/tatr_structure.onnx")
        log(f"exported {name}: {os.path.getsize(f'{target}/tatr_structure.onnx') / 2**20:.2f} MB")
    log("all candidates exported")


if __name__ == "__main__":
    # The version must end as complete so its output stays downloadable; the real result is the printed code.
    code = 0
    try:
        main()
    except Exception:
        traceback.print_exc()
        code = 1
    print(f"RESULT_CODE={code}", flush=True)
    sys.exit(0)
