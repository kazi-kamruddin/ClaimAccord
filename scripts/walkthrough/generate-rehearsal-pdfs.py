from __future__ import annotations

import argparse
from datetime import date
import importlib.util
from pathlib import Path
import re
import sys


def load_render_module() -> object:
    repo_root = Path(__file__).resolve().parents[2]
    source_path = repo_root / "data" / "dev-lite" / "hands-on-readiness" / "generate-recording-pack.py"
    spec = importlib.util.spec_from_file_location("recording_pack_gen", source_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load generator module at {source_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


REHEARSAL_NAME_BY_KEY = {
    "Kazi Kamruddin Ahmed": ("Rehearsal Alpha Patient", "Rehearsal-Alpha-Patient"),
    "Sumit Majumder": ("Rehearsal Beta Patient", "Rehearsal-Beta-Patient"),
    "Abdullah Ishtiaq": ("Rehearsal Gamma Patient", "Rehearsal-Gamma-Patient"),
    "Sadik Rahman": ("Rehearsal Delta Patient", "Rehearsal-Delta-Patient"),
    "Rakibul Islam Rahi": ("Rehearsal Epsilon Patient", "Rehearsal-Epsilon-Patient"),
    "Audit Sampling Demo": ("Rehearsal Audit Patient", "Rehearsal-Audit-Patient"),
    "Approval Retirement Demo": ("Rehearsal Retire Patient", "Rehearsal-Retire-Patient"),
}


def generate_rehearsal_pdfs(*, service_date: str, tag: str, output_dir: Path) -> list[Path]:
    parsed_date = date.fromisoformat(service_date)
    if not re.fullmatch(r"[A-Z0-9]{2,8}", tag):
        raise ValueError(f"Invalid rehearsal tag '{tag}': use 2-8 uppercase alphanumeric chars.")

    pres_receipts = (
        Path(__file__).resolve().parents[2]
        / "data"
        / "dev-lite"
        / "hands-on-readiness"
        / "recording-receipts"
    ).resolve()
    if output_dir.resolve() == pres_receipts:
        raise RuntimeError("Refusing to write rehearsal PDFs into the presentation recording-receipts directory.")

    mod = load_render_module()
    date_compact = parsed_date.strftime("%Y%m%d")
    generated: list[Path] = []
    output_dir.mkdir(parents=True, exist_ok=True)

    for spec in mod.INVOICE_SPECS:
        patient_name, patient_slug = REHEARSAL_NAME_BY_KEY[spec["patient_name"]]
        invoice_no = f"RH-DX-{date_compact}-{tag}-{spec['suffix']}"
        variant_part = f"-{spec['variant']}" if spec["variant"] else ""
        filename = f"{invoice_no}-{patient_slug}{variant_part}.pdf"
        out_path = output_dir / filename
        mod.render_invoice(
            output_path=out_path,
            invoice=invoice_no,
            service_date=parsed_date.isoformat(),
            patient_name=patient_name,
            diagnosis=spec["diagnosis"],
            total_minor=spec["total_minor"],
            items=spec["items"],
        )
        generated.append(out_path)

    return generated


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate isolated synthetic rehearsal diagnostic invoice PDFs.")
    parser.add_argument("--date", required=True, help="Service date YYYY-MM-DD")
    parser.add_argument("--tag", required=True, help="Unique uppercase alphanumeric rehearsal tag (2-8 chars)")
    parser.add_argument("--output-dir", required=True, help="Output directory inside walkthrough run folder")
    args = parser.parse_args()

    files = generate_rehearsal_pdfs(
        service_date=args.date,
        tag=args.tag.upper(),
        output_dir=Path(args.output_dir),
    )
    print(f"Generated {len(files)} isolated rehearsal PDFs in {args.output_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
