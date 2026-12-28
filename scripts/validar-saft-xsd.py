#!/usr/bin/env python3
"""
Valida ficheiros SAF-T (PT) 1.04_01 contra o XSD oficial da AT (XML Schema 1.1).

Uso: python scripts/validar-saft-xsd.py docs/svat/saftpt1.04_01.xsd ficheiro1.xml [ficheiro2.xml ...]
Requer: pip install xmlschema
"""
import sys
from pathlib import Path

try:
    import xmlschema
except ImportError:
    print("ERRO: instalar xmlschema (pip install xmlschema)", file=sys.stderr)
    sys.exit(2)


def main() -> int:
    if len(sys.argv) < 3:
        print("Uso: validar-saft-xsd.py <xsd> <xml> [xml ...]", file=sys.stderr)
        return 2
    xsd = Path(sys.argv[1])
    if not xsd.is_file():
        print(f"ERRO: XSD não encontrado: {xsd}", file=sys.stderr)
        return 2
    schema_cls = getattr(xmlschema, "XMLSchema11", xmlschema.XMLSchema)
    schema = schema_cls(str(xsd))
    falhas = 0
    for raw in sys.argv[2:]:
        xml = Path(raw)
        if not xml.is_file():
            print(f"✗ {xml}: ficheiro não encontrado")
            falhas += 1
            continue
        try:
            errors = list(schema.iter_errors(str(xml)))
            if errors:
                falhas += 1
                print(f"✗ {xml.name}: {len(errors)} erro(s) contra o XSD oficial")
                for e in errors[:10]:
                    linha = next((p.line for p in (e.path or []) if hasattr(p, "line")), "?")
                    print(f"  linha {linha}: {e.reason}")
            else:
                print(f"✓ {xml.name}: válido contra o XSD oficial ({xsd.name})")
        except Exception as exc:  # noqa: BLE001
            falhas += 1
            print(f"✗ {xml.name}: {exc}")
    return 1 if falhas else 0


if __name__ == "__main__":
    sys.exit(main())
