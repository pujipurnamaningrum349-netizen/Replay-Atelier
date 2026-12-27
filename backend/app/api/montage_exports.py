"""Montage export history CRUD routes."""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from ..databases import montage_db
from ..env_utils import load_config
from ..features.lite_cut.stream import stream_file_with_range, validate_recorded_clip_path
from ..replay_atelier import require_local_request
from ..video_history import (
    attach_video_info,
    configured_video_folder,
    folder_video_rows,
    is_video_path,
    move_video_file,
    organized_video_path,
    video_category,
    video_folder_id,
)
from ..montage_export_runtime import montage_export_job_snapshot, montage_export_jobs

router = APIRouter(tags=["montage-exports"])
VideoKind = Literal["folder", "recorded", "exports"]
_video_change_lock = asyncio.Lock()


@router.get("/api/montage/exports")
async def list_montage_exports(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    status: str | None = Query(None),
    hide_missing: bool = Query(False),
    sort_by: Literal["time", "name", "size"] = "time",
    direction: Literal["asc", "desc"] = "desc",
):
    items, total = await montage_db.list_exports(limit=limit, offset=offset, status=status or None,
                                                hide_missing=hide_missing, sort_by=sort_by, direction=direction)
    items = await attach_video_info(items)
    return {"items": items, "total": total, "limit": limit, "offset": offset}


@router.get("/api/montage/video-folder")
async def list_montage_video_folder(
    request: Request,
    limit: int = Query(15, ge=1, le=50),
    offset: int = Query(0, ge=0),
    category: str = Query("", max_length=100),
):
    require_local_request(request)
    folder = configured_video_folder(load_config().montage_export_dir)
    rows = await asyncio.to_thread(folder_video_rows, folder) if folder else []
    categories = sorted({row["video_category"] for row in rows if row["video_category"]})
    if category:
        rows = [row for row in rows if row["video_category"] == category]
    return {
        "items": await attach_video_info(rows[offset:offset + limit]),
        "total": len(rows),
        "folder": str(folder) if folder else "",
        "categories": categories,
    }


async def _history_video_path(kind: VideoKind, video_id: str, folder: Path | None) -> Path:
    if kind == "folder":
        rows = await asyncio.to_thread(folder_video_rows, folder) if folder else []
        row = next((row for row in rows if row["id"] == video_id), None)
    else:
        if not video_id.isascii() or not video_id.isdecimal() or len(video_id) > 18:
            raise HTTPException(404, "找不到视频。")
        numeric_id = int(video_id)
        if kind == "recorded":
            row = (await montage_db.get_recorded_clips_by_ids([numeric_id])).get(numeric_id)
        else:
            row = await montage_db.get_export(numeric_id)
            if row and row["status"] != "done":
                raise HTTPException(409, "只能操作已导出的成片。")
    if not row or not row.get("output_path"):
        raise HTTPException(404, "找不到视频。")
    path = Path(row["output_path"]).expanduser()
    if not is_video_path(path) or path.is_symlink():
        raise HTTPException(400, "视频路径无效。")
    return path


@router.get("/api/montage/video-folder/{video_id}/stream")
async def stream_montage_folder_video(video_id: str, request: Request):
    require_local_request(request)
    folder = configured_video_folder(load_config().montage_export_dir)
    path = await _history_video_path("folder", video_id, folder)
    return await stream_file_with_range(validate_recorded_clip_path(str(path)), request)


class OrganizeVideoBody(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    category: str = Field(default="", max_length=70)


@router.post("/api/montage/videos/{kind}/{video_id}/play")
async def play_system_video(kind: VideoKind, video_id: str, request: Request):
    require_local_request(request)
    if os.name != "nt":
        raise HTTPException(400, "当前系统不支持此播放器选项。")
    folder = configured_video_folder(load_config().montage_export_dir)
    source = await _history_video_path(kind, video_id, folder)
    # Resolve a known media record, never a caller-supplied path or shell command.
    if source.drive.startswith("\\") or ":" in str(source)[2:] or not source.is_file():
        raise HTTPException(404, "找不到本地视频。")
    path = source.resolve()
    if not is_video_path(path) or path.drive.startswith("\\"):
        raise HTTPException(400, "视频路径无效。")
    try:
        await asyncio.to_thread(os.startfile, str(path), "open")
    except OSError as error:
        raise HTTPException(409, "无法打开系统播放器，请检查视频默认应用或改用内置播放器。") from error
    return {"opened": True}


def _copy_file_to_windows_clipboard(path: Path) -> None:
    import subprocess

    env = os.environ.copy()
    env["REPLAY_ATELIER_COPY_PATH"] = str(path)
    script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$col = New-Object System.Collections.Specialized.StringCollection; "
        "[void]$col.Add($env:REPLAY_ATELIER_COPY_PATH); "
        "[System.Windows.Forms.Clipboard]::SetFileDropList($col)"
    )
    cp = subprocess.run(
        ["powershell", "-NoProfile", "-STA", "-Command", script],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=10,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if cp.returncode != 0:
        raise OSError((cp.stderr or b"").decode("utf-8", errors="replace").strip() or "Clipboard copy failed")


@router.post("/api/montage/videos/{kind}/{video_id}/copy")
async def copy_video_file(kind: VideoKind, video_id: str, request: Request):
    require_local_request(request)
    if os.name != "nt":
        raise HTTPException(400, "当前系统不支持复制视频文件到剪贴板。")
    folder = configured_video_folder(load_config().montage_export_dir)
    source = await _history_video_path(kind, video_id, folder)
    if source.drive.startswith("\\") or ":" in str(source)[2:] or not source.is_file():
        raise HTTPException(404, "找不到本地视频。")
    path = source.resolve()
    if not is_video_path(path) or path.drive.startswith("\\"):
        raise HTTPException(400, "视频路径无效。")
    try:
        await asyncio.to_thread(_copy_file_to_windows_clipboard, path)
    except (OSError, Exception) as error:  # noqa: BLE001
        raise HTTPException(500, "复制视频文件失败，请重试。") from error
    return {"copied": True, "path": str(path)}


@router.post("/api/montage/videos/{kind}/{video_id}/organize")
async def organize_montage_video(kind: VideoKind, video_id: str, body: OrganizeVideoBody, request: Request):
    require_local_request(request)
    folder = configured_video_folder(load_config().montage_export_dir)
    if folder is None:
        raise HTTPException(400, "请先在导出设置中指定视频文件夹。")
    async with _video_change_lock:
        source = await _history_video_path(kind, video_id, folder)
        if not source.is_file():
            raise HTTPException(404, "视频文件已不存在。")
        recording = kind == "recorded" or source.resolve().is_relative_to(folder.resolve() / "录制")
        try:
            target = organized_video_path(folder, source, body.name, body.category, recording=recording)
            await asyncio.to_thread(target.parent.mkdir, parents=True, exist_ok=True)
            await asyncio.to_thread(move_video_file, source, target)
        except FileExistsError as exc:
            raise HTTPException(409, "该分类里已有同名视频。") from exc
        except (OSError, ValueError) as exc:
            raise HTTPException(400, str(exc)) from exc
        try:
            await montage_db.sync_video_path(source, target, export_name=target.stem)
        except Exception:
            await asyncio.to_thread(move_video_file, target, source)
            raise
        for job in montage_export_jobs.values():
            if Path(job.output_path) == source and job.status == "done":
                job.output_path = str(target)
        return {
            "old_path": str(source),
            "output_path": str(target),
            "filename": target.name,
            "video_category": video_category(target, folder),
            "folder_id": video_folder_id(target),
        }


@router.delete("/api/montage/videos/{kind}/{video_id}")
async def delete_montage_video(kind: VideoKind, video_id: str, request: Request):
    require_local_request(request)
    folder = configured_video_folder(load_config().montage_export_dir)
    async with _video_change_lock:
        source = await _history_video_path(kind, video_id, folder)
        try:
            await asyncio.to_thread(source.unlink, missing_ok=True)
        except OSError as exc:
            raise HTTPException(409, "文件删除失败，请先关闭正在使用此视频的程序。") from exc
        await montage_db.sync_video_path(source, None)
        for export_id, job in list(montage_export_jobs.items()):
            if Path(job.output_path) == source and job.status == "done":
                montage_export_jobs.pop(export_id, None)
        return {"old_path": str(source), "deleted": True}


@router.get("/api/montage/exports/{export_id}/stream")
async def stream_montage_export(export_id: int, request: Request):
    require_local_request(request)
    row = await montage_db.get_export(export_id)
    if not row or row.get("status") != "done" or not row.get("output_path"):
        raise HTTPException(404, "找不到已导出的成片")
    return await stream_file_with_range(validate_recorded_clip_path(row["output_path"]), request)


@router.get("/api/montage/exports/{export_id}")
async def get_montage_export(export_id: int):
    job = montage_export_jobs.get(int(export_id))
    if job is not None:
        return montage_export_job_snapshot(job)
    row = await montage_db.get_export(export_id)
    if not row:
        raise HTTPException(404, "导出记录不存在")
    return {**row, "export_id": row["id"], "error": row.get("error_msg") or ""}


@router.post("/api/montage/exports/{export_id}/cancel")
async def cancel_montage_export(export_id: int):
    job = montage_export_jobs.get(int(export_id))
    if job is None:
        row = await montage_db.get_export(export_id)
        if not row:
            raise HTTPException(404, "导出记录不存在")
        raise HTTPException(409, "导出任务已不在运行")
    if job.status in {"done", "error", "cancelled"}:
        return montage_export_job_snapshot(job)
    job.cancel_event.set()
    job.status = "cancelling"
    job.stage = "cancelling"
    await montage_db.update_export(
        job.export_id,
        status="cancelling",
        output_path=job.output_path,
    )
    return montage_export_job_snapshot(job)


class RenameExportBody(BaseModel):
    name: str = Field(..., max_length=200)


@router.patch("/api/montage/exports/{export_id}")
async def rename_montage_export(export_id: int, body: RenameExportBody):
    await montage_db.rename_export(export_id, body.name)
    return {"ok": True}


@router.delete("/api/montage/exports/{export_id}")
async def delete_montage_export(
    export_id: int,
    delete_file: bool = Query(False),
):
    job = montage_export_jobs.get(int(export_id))
    if job is not None and job.status in {"queued", "running", "cancelling"}:
        raise HTTPException(409, "导出任务仍在运行，完成后才能删除")
    output_path = await montage_db.delete_export(export_id)
    if output_path is None:
        raise HTTPException(404, "导出记录不存在")
    file_deleted = False
    if delete_file and output_path:
        try:
            os.remove(output_path)
            file_deleted = True
        except FileNotFoundError:
            file_deleted = False
        except OSError as e:
            raise HTTPException(400, f"文件删除失败：{e}") from e
    montage_export_jobs.pop(int(export_id), None)
    return {"ok": True, "file_deleted": file_deleted}


class BatchDeleteExportsBody(BaseModel):
    ids: list[int] = Field(..., min_length=1)
    delete_files: bool = False


@router.post("/api/montage/exports/batch-delete")
async def batch_delete_montage_exports(body: BatchDeleteExportsBody):
    active_ids = [
        int(export_id)
        for export_id in body.ids
        if montage_export_jobs.get(int(export_id)) is not None
        and montage_export_jobs[int(export_id)].status in {"queued", "running", "cancelling"}
    ]
    if active_ids:
        raise HTTPException(409, "选中的导出任务仍在运行，完成后才能删除")
    paths = await montage_db.delete_exports_batch(body.ids)
    file_results: dict[str, str] = {}
    if body.delete_files:
        for p in paths:
            if not p:
                continue
            try:
                os.remove(p)
                file_results[p] = "deleted"
            except FileNotFoundError:
                file_results[p] = "not_found"
            except OSError as e:
                file_results[p] = f"error: {e}"
    for export_id in body.ids:
        montage_export_jobs.pop(int(export_id), None)
    return {"ok": True, "deleted_count": len(paths), "file_results": file_results}


class MediaCollectionItem(BaseModel):
    id: str = Field(..., min_length=1, max_length=80)
    name: str = Field(..., min_length=1, max_length=80)
    clipIds: list[str] = Field(default_factory=list)


class ReplaceMediaCollectionsBody(BaseModel):
    collections: list[MediaCollectionItem] = Field(default_factory=list)


@router.get("/api/montage/collections")
async def get_media_collections():
    collections = await montage_db.list_media_collections()
    return {"collections": collections}


@router.put("/api/montage/collections")
async def put_media_collections(body: ReplaceMediaCollectionsBody):
    saved = await montage_db.replace_media_collections(
        [item.model_dump() for item in body.collections]
    )
    return {"ok": True, "collections": saved}
