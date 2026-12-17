"""Эндпоинты дообучения модели и чтения логов обучения."""
import sqlite3
import pickle
from datetime import datetime
from pathlib import Path

import numpy as np
from flask import Blueprint, jsonify
from sklearn.metrics import silhouette_score

from data_gen import generate_batch, random_batch_size

training_bp = Blueprint("training", __name__)

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "meteo.db"
MODEL_PATH = BASE_DIR / "model.pkl"


def _get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def _next_version(cur):
    """Следующая версия модели (число)."""
    cur.execute("SELECT model_version FROM training_logs ORDER BY id DESC LIMIT 1")
    row = cur.fetchone()
    if row is None:
        return 2  # v1 уже обучена в init_db.py
    try:
        return int(row["model_version"]) + 1
    except (ValueError, TypeError):
        digits = "".join(ch for ch in str(row["model_version"]) if ch.isdigit())
        return int(digits) + 1 if digits else 2


def _write_log(cur, version, status, inertia=None, silhouette=None):
    cur.execute(
        """
        INSERT INTO training_logs (timestamp, model_version, status, inertia, silhouette)
        VALUES (?, ?, ?, ?, ?)
        """,
        (
            datetime.now().isoformat(timespec="seconds"),
            str(version),
            status,
            inertia,
            silhouette,
        ),
    )


@training_bp.route("/train", methods=["POST"])
def api_train():
    """Дообучение модели."""
    conn = _get_conn()
    cur = conn.cursor()
    version = None
    try:
        # 1. генерируем новую порцию и пишем в history
        n = random_batch_size()
        new_rows = generate_batch(n)
        cur.executemany(
            "INSERT INTO history (Temperature, Humidity) VALUES (?, ?)",
            new_rows,
        )
        conn.commit()

        # 2. читаем все данные из history
        cur.execute("SELECT Temperature, Humidity FROM history")
        all_rows = cur.fetchall()
        X = np.array(
            [[r["Temperature"], r["Humidity"]] for r in all_rows], dtype=float
        )

        # 3. загружаем модель
        with open(MODEL_PATH, "rb") as f:
            payload = pickle.load(f)
        model = payload["model"]

        # 4. дообучаем (именно partial_fit!)
        model.partial_fit(X)

        # 5. метрики
        inertia = float(model.inertia_)
        labels = model.labels_
        try:
            sil = float(silhouette_score(X, labels))
        except Exception:
            sil = None

        # 6. версия и сохранение
        version = _next_version(cur)
        payload["model"] = model
        payload["version"] = version
        with open(MODEL_PATH, "wb") as f:
            pickle.dump(payload, f)

        # 7. лог
        _write_log(cur, version, "success", inertia, sil)
        conn.commit()

        return jsonify({
            "status": "success",
            "version": version,
            "inertia": inertia,
            "silhouette": sil,
            "added_rows": n,
        })

    except Exception as e:
        try:
            if version is None:
                version = _next_version(cur)
            _write_log(cur, version, f"error: {e}", None, None)
            conn.commit()
        except Exception:
            pass
        return jsonify({"status": "error", "message": str(e)}), 500
    finally:
        conn.close()


@training_bp.route("/logs", methods=["GET"])
def api_logs():
    """Последние записи журнала обучения."""
    conn = _get_conn()
    cur = conn.cursor()
    cur.execute(
        "SELECT id, timestamp, model_version, status, inertia, silhouette "
        "FROM training_logs ORDER BY id DESC LIMIT 20"
    )
    rows = cur.fetchall()
    conn.close()
    return jsonify([
        {
            "id": r["id"],
            "timestamp": r["timestamp"],
            "model_version": r["model_version"],
            "status": r["status"],
            "inertia": r["inertia"],
            "silhouette": r["silhouette"],
        }
        for r in rows
    ])