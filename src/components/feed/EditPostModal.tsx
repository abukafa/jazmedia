"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Image as ImageIcon,
  Video,
  FileText,
  Gamepad2,
  X,
  Plus,
  ChevronLeft,
  ChevronRight,
  UploadCloud,
  RotateCcw,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Lock,
  ExternalLink,
  Trash2,
} from "lucide-react";
import {
  getPostFormData,
  getTaskDetail,
  updateTask,
  type PostFormData,
  type UpdateTaskMediaItem,
} from "@/lib/actions/task";
import {
  createDriveUploadSession,
  trashFromGDrive,
} from "@/lib/actions/upload";
import { getDirectMediaUrl, getPreviewUrl } from "@/lib/utils/media";

export interface EditPostTaskInitial {
  id: string;
  caption: string;
  mediaType: "image" | "video" | "document" | "scratch";
  mediaUrls: string[];
  status?: string;
  projectTitle?: string;
  project?: {
    id: string;
    title: string;
    managerId?: string;
  };
  collaborators?: Array<{
    id?: string;
    userId?: string | null;
    studentId?: string | null;
    name: string;
    image?: string;
  }>;
  review?: {
    grade: number;
    comment: string;
    mentorName: string;
  };
}

export interface UpdatedTaskData {
  id?: string;
  caption?: string;
  mediaUrl?: string;
  mediaUrls?: string[];
  projectTitle?: string;
  project?: {
    id: string;
    title: string;
    managerId?: string;
  };
  collaborators?: Array<{
    id?: string;
    userId?: string | null;
    studentId?: string | null;
    name: string;
    image: string;
  }>;
  status?: string;
}

interface EditPostModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task: EditPostTaskInitial;
  isAdmin: boolean;
  onSaved: (updatedTask: UpdatedTaskData | null | undefined) => void;
}

type ImageDraftItem =
  | { uid: string; kind: "existing"; url: string }
  | { uid: string; kind: "new"; file: File; previewUrl: string };

const MAX_IMAGES = 10;

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function EditPostModal({
  open,
  onOpenChange,
  task,
  isAdmin,
  onSaved,
}: EditPostModalProps) {
  const mediaType = task.mediaType || "image";

  const [isLoadingMeta, setIsLoadingMeta] = useState(open);
  const [projects, setProjects] = useState<PostFormData["projects"]>([]);
  const [users, setUsers] = useState<PostFormData["users"]>([]);

  // Form states
  const [caption, setCaption] = useState(task.caption || "");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    task.project?.id || null
  );
  const [fallbackProject, setFallbackProject] = useState<{ id: string; title: string } | null>(
    task.project?.id ? { id: task.project.id, title: task.project.title || task.projectTitle || "Project" } : null
  );
  const [collaborators, setCollaborators] = useState<string[]>([]);
  const [fallbackCollabs, setFallbackCollabs] = useState<
    Record<string, { name: string; image?: string }>
  >({});

  // Media draft states
  const [imageItems, setImageItems] = useState<ImageDraftItem[]>(() =>
    (task.mediaUrls || [])
      .filter((u) => typeof u === "string" && u.trim().length > 0)
      .map((url, idx) => ({ uid: `init-${idx}-${url}`, kind: "existing", url }))
  );
  const [existingSingleUrl, setExistingSingleUrl] = useState<string>(
    task.mediaUrls?.[0] || ""
  );
  const [replacementFile, setReplacementFile] = useState<File | null>(null);
  const [replacementPreviewUrl, setReplacementPreviewUrl] = useState<string | null>(null);
  const [scratchUrl, setScratchUrl] = useState<string>(
    mediaType === "scratch" ? task.mediaUrls?.[0] || "" : ""
  );
  const [localStatus, setLocalStatus] = useState<string>(task.status || "pending");
  const [localReviewComment, setLocalReviewComment] = useState<string>(
    task.review?.comment || ""
  );

  // Submission & progress states
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadPhase, setUploadPhase] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  // Track object URLs for reliable memory cleanup
  const objectUrlsRef = useRef<string[]>([]);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const singleFileInputRef = useRef<HTMLInputElement>(null);

  const registerObjectUrl = (url: string) => {
    objectUrlsRef.current.push(url);
    return url;
  };

  useEffect(() => {
    return () => {
      objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      objectUrlsRef.current = [];
    };
  }, []);

  const initialTaskRef = useRef(task);
  const dirtyRef = useRef({
    caption: false,
    project: false,
    media: false,
    collaborators: false,
  });

  // Hydrate canonical task details + form-data when modal opens
  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    const initTask = initialTaskRef.current;

    Promise.all([getTaskDetail(initTask.id), getPostFormData()])
      .then(([detailRes, formRes]) => {
        if (cancelled) return;

        const fetchedProjects = formRes.success && formRes.data ? formRes.data.projects : [];
        const fetchedUsers =
          formRes.success && formRes.data
            ? formRes.data.users.filter((u) => u.username || u.name)
            : [];

        setProjects(fetchedProjects);
        setUsers(fetchedUsers);

        const canonical = detailRes.success && detailRes.data ? detailRes.data : null;

        if (canonical) {
          if (!dirtyRef.current.caption) {
            setCaption(canonical.caption || "");
          }
          setLocalStatus(canonical.status || initTask.status || "pending");
          if (canonical.review?.comment) {
            setLocalReviewComment(canonical.review.comment);
          }

          // Hydrate project (only if user hasn't changed it yet)
          const projId = canonical.project?.id || initTask.project?.id || null;
          const projTitle =
            canonical.project?.title || canonical.projectTitle || initTask.projectTitle || "Project";
          if (projId) {
            if (!dirtyRef.current.project) {
              setSelectedProjectId(String(projId));
            }
            setFallbackProject({ id: String(projId), title: projTitle });
          }

          // Hydrate canonical mediaUrls (only if user hasn't modified media yet)
          if (!dirtyRef.current.media) {
            const canonicalUrls: string[] = Array.isArray(canonical.mediaUrls) && canonical.mediaUrls.length > 0
              ? canonical.mediaUrls.filter((u: unknown): u is string => typeof u === "string" && u.trim().length > 0)
              : canonical.mediaUrl
                ? [canonical.mediaUrl]
                : [];

            if (mediaType === "image" && canonicalUrls.length > 0) {
              setImageItems(
                canonicalUrls.map((url, idx) => ({
                  uid: `canon-${idx}-${url}`,
                  kind: "existing" as const,
                  url,
                }))
              );
            } else if (mediaType === "scratch" && canonicalUrls[0]) {
              setScratchUrl(canonicalUrls[0]);
            } else if (canonicalUrls[0]) {
              setExistingSingleUrl(canonicalUrls[0]);
            }
          }

          // Hydrate collaborators by matching userId / numeric_id / studentId
          if (!dirtyRef.current.collaborators) {
            type RawCollab = {
              id?: string;
              userId?: string | null;
              studentId?: string | null;
              name?: string;
              image?: string;
            };
            const rawCollabs: RawCollab[] = Array.isArray(canonical.collaborators)
              ? canonical.collaborators
              : initTask.collaborators || [];
            const resolvedCollabIds: string[] = [];
            const extraMap: Record<string, { name: string; image?: string }> = {};

            for (const c of rawCollabs) {
              const matchedUser = fetchedUsers.find(
                (u) =>
                  (c.userId && (String(u.id) === String(c.userId) || String(u.numeric_id) === String(c.userId))) ||
                  (c.studentId && u.studentId && String(u.studentId) === String(c.studentId)) ||
                  (!c.studentId && c.id && (String(u.id) === String(c.id) || String(u.numeric_id) === String(c.id)))
              );

              if (matchedUser) {
                if (!resolvedCollabIds.includes(matchedUser.id)) {
                  resolvedCollabIds.push(matchedUser.id);
                }
              } else {
                // Use student:<id> prefix when no userId exists to prevent numeric ID collision with unrelated Users
                const fallbackId = c.userId
                  ? String(c.userId)
                  : c.studentId
                    ? `student:${c.studentId}`
                    : c.id
                      ? String(c.id)
                      : "";
                if (fallbackId && !resolvedCollabIds.includes(fallbackId)) {
                  resolvedCollabIds.push(fallbackId);
                  extraMap[fallbackId] = { name: c.name || "Member", image: c.image };
                }
              }
            }

            setCollaborators(resolvedCollabIds);
            setFallbackCollabs(extraMap);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.warn("EditPostModal hydration warning:", err);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingMeta(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, mediaType]);

  // Combine active projects with current project if archived/completed
  const projectOptions = useMemo(() => {
    const list = [...projects];
    if (
      fallbackProject &&
      !list.some((p) => String(p.id) === String(fallbackProject.id))
    ) {
      list.unshift({
        id: fallbackProject.id,
        title: `${fallbackProject.title} (Saat Ini)`,
      });
    }
    return list;
  }, [projects, fallbackProject]);

  const isScratchValid = useMemo(() => {
    if (mediaType !== "scratch") return true;
    return /scratch\.mit\.edu\/projects\/\d+/.test(scratchUrl.trim());
  }, [mediaType, scratchUrl]);

  const isCurrentApprovedLocked = localStatus === "approved" && !isAdmin;

  // Image carousel handlers
  const handleAddImages = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    if (picked.length === 0) return;

    const remaining = MAX_IMAGES - imageItems.length;
    if (remaining <= 0) {
      setErrorMsg(`Maksimal ${MAX_IMAGES} gambar dalam satu postingan.`);
      e.target.value = "";
      return;
    }

    const accepted = picked.slice(0, remaining);
    if (picked.length > remaining) {
      setErrorMsg(`Hanya ${remaining} gambar tambahan yang dimasukkan (maksimal ${MAX_IMAGES} gambar).`);
    } else {
      setErrorMsg("");
    }

    const newDrafts: ImageDraftItem[] = accepted.map((file, idx) => ({
      uid: `new-${Date.now()}-${idx}-${file.name}`,
      kind: "new",
      file,
      previewUrl: registerObjectUrl(URL.createObjectURL(file)),
    }));

    dirtyRef.current.media = true;
    setImageItems((prev) => [...prev, ...newDrafts]);
    e.target.value = "";
  };

  const handleRemoveImage = (uid: string) => {
    dirtyRef.current.media = true;
    setImageItems((prev) => prev.filter((item) => item.uid !== uid));
  };

  const handleMoveImage = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= imageItems.length) return;
    dirtyRef.current.media = true;
    setImageItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  };

  // Single file (video / document) handlers
  const handleSelectSingleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg("");
    dirtyRef.current.media = true;
    setReplacementFile(file);
    if (mediaType === "video") {
      setReplacementPreviewUrl(registerObjectUrl(URL.createObjectURL(file)));
    } else {
      setReplacementPreviewUrl(null);
    }
    e.target.value = "";
  };

  const handleCancelSingleReplacement = () => {
    dirtyRef.current.media = true;
    setReplacementFile(null);
    setReplacementPreviewUrl(null);
  };

  // Collaborator handlers
  const handleAddCollaborator = (userId: string | null) => {
    if (!userId) return;
    dirtyRef.current.collaborators = true;
    if (!collaborators.includes(userId)) {
      setCollaborators((prev) => [...prev, userId]);
    }
  };

  const handleRemoveCollaborator = (userId: string) => {
    dirtyRef.current.collaborators = true;
    setCollaborators((prev) => prev.filter((id) => id !== userId));
  };

  // Direct resumable upload helper (same reliable XHR mechanism as /post)
  const uploadFileToDrive = async (file: File, uploadUrl: string) => {
    return new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", uploadUrl, true);
      xhr.setRequestHeader(
        "Content-Type",
        file.type || "application/octet-stream"
      );

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          setUploadProgress(Math.round((e.loaded / e.total) * 100));
        }
      };

      xhr.onload = () => {
        if (xhr.status === 200 || xhr.status === 201) {
          try {
            const response = JSON.parse(xhr.responseText);
            if (response.id) resolve(response.id);
            else reject(new Error("ID file tidak ditemukan di respon Google Drive"));
          } catch {
            reject(new Error("Gagal membaca respon akhir Google Drive"));
          }
        } else {
          reject(new Error(`Gagal mengunggah file (HTTP ${xhr.status})`));
        }
      };

      xhr.onerror = () => {
        reject(
          new Error(
            "Koneksi terputus saat mengunggah ke Google Drive. Pastikan jaringan stabil."
          )
        );
      };

      xhr.send(file);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");

    // Caption-only path for non-admin editing an approved post
    if (isCurrentApprovedLocked) {
      setIsSubmitting(true);
      setUploadPhase("Menyimpan caption...");
      try {
        const res = await updateTask(task.id, {
          caption,
          captionOnly: true,
        });
        if (!res.success) {
          setErrorMsg(res.error || "Gagal menyimpan perubahan.");
          return;
        }
        onSaved(res.task);
        onOpenChange(false);
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : "Terjadi kesalahan saat menyimpan.");
      } finally {
        setIsSubmitting(false);
        setUploadPhase("");
      }
      return;
    }

    // Full edit validations
    if (mediaType === "image" && imageItems.length === 0) {
      setErrorMsg("Minimal harus ada 1 gambar dalam postingan.");
      return;
    }
    if (mediaType === "scratch" && !isScratchValid) {
      setErrorMsg("Masukkan tautan proyek Scratch yang valid (contoh: https://scratch.mit.edu/projects/123456).");
      return;
    }
    if ((mediaType === "video" || mediaType === "document") && !existingSingleUrl && !replacementFile) {
      setErrorMsg("File media tidak boleh kosong.");
      return;
    }

    setIsSubmitting(true);
    setUploadProgress(0);
    setUploadPhase("Mempersiapkan perubahan...");

    const uploadedFileIdsInSession: string[] = [];

    try {
      let mediaItemsPayload: UpdateTaskMediaItem[] = [];

      if (mediaType === "scratch") {
        mediaItemsPayload = [{ kind: "existing", url: scratchUrl.trim() }];
      } else if (mediaType === "image") {
        const newImages = imageItems.filter(
          (it): it is Extract<ImageDraftItem, { kind: "new" }> => it.kind === "new"
        );
        const uploadedUidToFileId = new Map<string, string>();

        for (let i = 0; i < newImages.length; i++) {
          const item = newImages[i];
          setUploadProgress(0);
          setUploadPhase(`Menyiapkan gambar ${i + 1}/${newImages.length}: ${item.file.name}...`);

          const resSession = await createDriveUploadSession(
            item.file.name,
            item.file.type || "image/jpeg",
            item.file.size,
            "images",
            typeof window !== "undefined" ? window.location.origin : undefined
          );

          if (!resSession.success || !resSession.uploadUrl) {
            throw new Error("Gagal membuat sesi upload: " + (resSession.error || "Unknown error"));
          }

          setUploadPhase(`Mengunggah gambar ${i + 1}/${newImages.length}...`);
          const fileId = await uploadFileToDrive(item.file, resSession.uploadUrl);
          uploadedFileIdsInSession.push(fileId);
          uploadedUidToFileId.set(item.uid, fileId);
        }

        mediaItemsPayload = imageItems.map((item) =>
          item.kind === "existing"
            ? { kind: "existing", url: item.url }
            : { kind: "new", fileId: uploadedUidToFileId.get(item.uid)! }
        );
      } else {
        // video or document
        if (replacementFile) {
          setUploadProgress(0);
          setUploadPhase(`Menyiapkan ${replacementFile.name}...`);

          const resSession = await createDriveUploadSession(
            replacementFile.name,
            replacementFile.type ||
              (mediaType === "video" ? "video/mp4" : "application/pdf"),
            replacementFile.size,
            mediaType + "s",
            typeof window !== "undefined" ? window.location.origin : undefined
          );

          if (!resSession.success || !resSession.uploadUrl) {
            throw new Error("Gagal membuat sesi upload: " + (resSession.error || "Unknown error"));
          }

          setUploadPhase(`Mengunggah ${replacementFile.name}...`);
          const fileId = await uploadFileToDrive(replacementFile, resSession.uploadUrl);
          uploadedFileIdsInSession.push(fileId);

          mediaItemsPayload = [{ kind: "new", fileId }];
        } else {
          mediaItemsPayload = [{ kind: "existing", url: existingSingleUrl }];
        }
      }

      setUploadProgress(100);
      setUploadPhase("Menyimpan perubahan postingan...");

      const res = await updateTask(task.id, {
        caption,
        projectId: selectedProjectId || undefined,
        collaborators,
        mediaItems: mediaItemsPayload,
      });

      if (!res.success) {
        setErrorMsg(res.error || "Gagal memperbarui postingan.");
        return;
      }

      onSaved(res.task);
      onOpenChange(false);
    } catch (err: unknown) {
      // Rollback any files uploaded directly from browser before server action was reached
      if (uploadedFileIdsInSession.length > 0) {
        await Promise.allSettled(
          uploadedFileIdsInSession.map((fid) => trashFromGDrive(fid))
        );
      }
      setErrorMsg(err instanceof Error ? err.message : "Terjadi kesalahan saat memperbarui postingan.");
    } finally {
      setIsSubmitting(false);
      setUploadPhase("");
      setUploadProgress(0);
    }
  };

  const mediaBadge = useMemo(() => {
    switch (mediaType) {
      case "video":
        return { label: "Video", icon: Video, cls: "bg-red-50 text-red-600 border-red-100" };
      case "document":
        return { label: "Dokumen PDF", icon: FileText, cls: "bg-amber-50 text-amber-700 border-amber-100" };
      case "scratch":
        return { label: "Scratch", icon: Gamepad2, cls: "bg-purple-50 text-purple-600 border-purple-100" };
      default:
        return { label: "Gambar", icon: ImageIcon, cls: "bg-blue-50 text-blue-600 border-blue-100" };
    }
  }, [mediaType]);

  const MediaBadgeIcon = mediaBadge.icon;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!isSubmitting) onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        showCloseButton={!isSubmitting}
        className="sm:max-w-xl max-h-[90vh] flex flex-col p-0 gap-0 overflow-hidden rounded-2xl bg-white"
      >
        {/* Header */}
        <DialogHeader className="px-5 py-4 border-b border-slate-100 bg-white shrink-0">
          <div className="flex items-center gap-2.5 pr-6">
            <DialogTitle className="text-base font-black text-slate-900">
              Edit Postingan
            </DialogTitle>
            <Badge
              variant="outline"
              className={`text-[11px] font-bold flex items-center gap-1 px-2 py-0.5 ${mediaBadge.cls}`}
            >
              <MediaBadgeIcon className="w-3 h-3" />
              {mediaBadge.label}
            </Badge>
            {isLoadingMeta && (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400 ml-auto" />
            )}
          </div>
        </DialogHeader>

        {/* Scrollable Form Body */}
        <form
          id="edit-post-form"
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto px-5 py-4 space-y-5"
        >
          {/* Error Banner */}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="flex-1">{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg("")}
                className="text-red-400 hover:text-red-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Approved Guard Banner */}
          {isCurrentApprovedLocked && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2.5">
              <Lock className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <div>
                <p className="font-bold">Postingan sudah disetujui (Approved)</p>
                <p className="text-emerald-700/90 mt-0.5 leading-relaxed">
                  Demi menjaga integritas nilai akhir, hanya <strong>caption</strong> yang dapat diperbarui. Hubungi admin jika media perlu diganti.
                </p>
              </div>
            </div>
          )}

          {/* Rejected Revision Context Banner */}
          {localStatus === "rejected" && localReviewComment && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <div>
                <p className="font-bold">Catatan Revisi Mentor:</p>
                <p className="italic mt-0.5 text-amber-800 leading-relaxed">
                  &ldquo;{localReviewComment}&rdquo;
                </p>
              </div>
            </div>
          )}

          {/* Section 1: Media Manager */}
          {!isCurrentApprovedLocked && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-bold text-slate-800">
                  Media Postingan
                </Label>
                {mediaType === "image" && (
                  <span className="text-[11px] font-semibold text-slate-400">
                    {imageItems.length} / {MAX_IMAGES} gambar
                  </span>
                )}
              </div>

              {/* IMAGE CAROUSEL MANAGER */}
              {mediaType === "image" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                    {imageItems.map((item, idx) => {
                      const thumbSrc =
                        item.kind === "existing"
                          ? getDirectMediaUrl(item.url, "image")
                          : item.previewUrl;
                      return (
                        <div
                          key={item.uid}
                          className="relative aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-100 group"
                        >
                          <img
                            src={thumbSrc}
                            alt={`Media ${idx + 1}`}
                            className="w-full h-full object-cover"
                          />

                          {/* Order & New badges */}
                          <div className="absolute top-1.5 left-1.5 flex items-center gap-1">
                            <span className="px-1.5 py-0.5 rounded-md bg-black/65 text-white text-[10px] font-bold">
                              {idx + 1}
                            </span>
                            {item.kind === "new" && (
                              <span className="px-1.5 py-0.5 rounded-md bg-blue-600 text-white text-[9px] font-bold uppercase">
                                Baru
                              </span>
                            )}
                          </div>

                          {/* Delete button */}
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => handleRemoveImage(item.uid)}
                            title="Hapus gambar"
                            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-red-600/90 hover:bg-red-600 text-white flex items-center justify-center shadow-sm transition-transform active:scale-95"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>

                          {/* Reorder controls */}
                          {imageItems.length > 1 && (
                            <div className="absolute bottom-1.5 inset-x-1.5 flex items-center justify-between gap-1">
                              <button
                                type="button"
                                disabled={isSubmitting || idx === 0}
                                onClick={() => handleMoveImage(idx, -1)}
                                title="Geser ke kiri"
                                className="w-6 h-6 rounded-md bg-black/65 hover:bg-black/85 disabled:opacity-30 text-white flex items-center justify-center"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isSubmitting || idx === imageItems.length - 1}
                                onClick={() => handleMoveImage(idx, 1)}
                                title="Geser ke kanan"
                                className="w-6 h-6 rounded-md bg-black/65 hover:bg-black/85 disabled:opacity-30 text-white flex items-center justify-center"
                              >
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Add Image Tile */}
                    {imageItems.length < MAX_IMAGES && (
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => imageInputRef.current?.click()}
                        className="aspect-square rounded-xl border-2 border-dashed border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 flex flex-col items-center justify-center gap-1 text-slate-400 hover:text-blue-600 transition-colors cursor-pointer"
                      >
                        <Plus className="w-5 h-5" />
                        <span className="text-[11px] font-bold">Tambah</span>
                      </button>
                    )}
                  </div>

                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleAddImages}
                    className="hidden"
                  />

                  <p className="text-[11px] text-slate-500">
                    Gunakan panah untuk mengubah urutan slide. Gambar lama yang dihapus akan dipindahkan ke Trash Google Drive secara otomatis setelah disimpan.
                  </p>
                </div>
              )}

              {/* VIDEO REPLACEMENT MANAGER */}
              {mediaType === "video" && (
                <div className="space-y-2.5">
                  <div className="rounded-xl overflow-hidden border border-slate-200 bg-black relative">
                    <video
                      key={replacementPreviewUrl || existingSingleUrl}
                      src={
                        replacementPreviewUrl ||
                        getDirectMediaUrl(existingSingleUrl, "video")
                      }
                      controls
                      preload="metadata"
                      className="w-full max-h-52 object-contain"
                    />
                    {replacementFile && (
                      <div className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-blue-600 text-white text-[10px] font-bold shadow">
                        Video Baru • {formatBytes(replacementFile.size)}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isSubmitting}
                      onClick={() => singleFileInputRef.current?.click()}
                      className="text-xs font-bold"
                    >
                      <UploadCloud className="w-3.5 h-3.5 mr-1.5 text-blue-600" />
                      {replacementFile ? "Pilih Video Lain" : "Ganti Video"}
                    </Button>
                    {replacementFile && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isSubmitting}
                        onClick={handleCancelSingleReplacement}
                        className="text-xs text-slate-500"
                      >
                        <RotateCcw className="w-3.5 h-3.5 mr-1" />
                        Batalkan Penggantian
                      </Button>
                    )}
                  </div>

                  <input
                    ref={singleFileInputRef}
                    type="file"
                    accept="video/*"
                    onChange={handleSelectSingleFile}
                    className="hidden"
                  />

                  <p className="text-[11px] text-slate-500">
                    Video baru akan diunggah langsung ke Google Drive. Video lama dipindahkan ke Trash Google Drive hanya setelah penyimpanan berhasil.
                  </p>
                </div>
              )}

              {/* DOCUMENT (PDF) REPLACEMENT MANAGER */}
              {mediaType === "document" && (
                <div className="space-y-2.5">
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      {replacementFile ? (
                        <>
                          <div className="flex items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[9px] font-bold uppercase">
                              Baru
                            </span>
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {replacementFile.name}
                            </p>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {formatBytes(replacementFile.size)} • Siap diunggah ke Google Drive
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="text-xs font-bold text-slate-900">
                            Dokumen PDF Saat Ini
                          </p>
                          {existingSingleUrl && (
                            <a
                              href={getPreviewUrl(existingSingleUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:underline mt-0.5"
                            >
                              Pratinjau Dokumen
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isSubmitting}
                      onClick={() => singleFileInputRef.current?.click()}
                      className="text-xs font-bold"
                    >
                      <UploadCloud className="w-3.5 h-3.5 mr-1.5 text-amber-600" />
                      {replacementFile ? "Pilih PDF Lain" : "Ganti Dokumen PDF"}
                    </Button>
                    {replacementFile && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isSubmitting}
                        onClick={handleCancelSingleReplacement}
                        className="text-xs text-slate-500"
                      >
                        <RotateCcw className="w-3.5 h-3.5 mr-1" />
                        Batalkan Penggantian
                      </Button>
                    )}
                  </div>

                  <input
                    ref={singleFileInputRef}
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={handleSelectSingleFile}
                    className="hidden"
                  />
                </div>
              )}

              {/* SCRATCH URL EDITOR */}
              {mediaType === "scratch" && (
                <div className="space-y-1.5">
                  <Input
                    type="url"
                    value={scratchUrl}
                    onChange={(e) => {
                      dirtyRef.current.media = true;
                      setScratchUrl(e.target.value);
                    }}
                    disabled={isSubmitting}
                    placeholder="https://scratch.mit.edu/projects/1383552834"
                    className="text-sm"
                  />
                  {scratchUrl.trim() && (
                    <p
                      className={`text-[11px] font-semibold flex items-center gap-1 ${
                        isScratchValid ? "text-emerald-600" : "text-red-500"
                      }`}
                    >
                      {isScratchValid ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Tautan proyek Scratch valid
                        </>
                      ) : (
                        <>
                          <AlertCircle className="w-3.5 h-3.5" />
                          Format tautan Scratch tidak valid (harus memuat scratch.mit.edu/projects/ID)
                        </>
                      )}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Section 2: Project Selector */}
          {!isCurrentApprovedLocked && (
            <div className="space-y-2">
              <Label className="text-xs font-bold text-slate-800">Proyek</Label>
              <Select
                value={selectedProjectId || null}
                onValueChange={(val) => {
                  dirtyRef.current.project = true;
                  setSelectedProjectId(val);
                }}
                disabled={isSubmitting}
              >
                <SelectTrigger className="w-full text-sm">
                  <SelectValue placeholder="-- Pilih Proyek --">
                    {selectedProjectId
                      ? projectOptions.find((p) => String(p.id) === String(selectedProjectId))
                          ?.title
                      : undefined}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {projectOptions.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Section 3: Caption */}
          <div className="space-y-2">
            <Label className="text-xs font-bold text-slate-800">
              Caption / Catatan Postingan
            </Label>
            <Textarea
              value={caption}
              onChange={(e) => {
                dirtyRef.current.caption = true;
                setCaption(e.target.value);
              }}
              disabled={isSubmitting}
              placeholder="Ceritakan proses atau detail karyamu..."
              rows={4}
              className="resize-none text-sm"
            />
          </div>

          {/* Section 4: Collaborators */}
          {!isCurrentApprovedLocked && (
            <div className="space-y-2">
              <Label className="text-xs font-bold text-slate-800 flex items-center justify-between">
                <span>Kolaborator</span>
                <span className="text-[10px] font-normal text-slate-400">
                  Opsional
                </span>
              </Label>

              {collaborators.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pb-1">
                  {collaborators.map((cid) => {
                    const matched = users.find((u) => String(u.id) === String(cid));
                    const fallback = fallbackCollabs[cid];
                    const name = matched?.name || fallback?.name || `Member #${cid}`;
                    const img = matched?.image || fallback?.image;
                    return (
                      <div
                        key={cid}
                        className="flex items-center gap-1.5 bg-blue-50 text-blue-700 px-2.5 py-1 rounded-full text-xs font-bold border border-blue-100"
                      >
                        <img
                          src={img ? getDirectMediaUrl(img, "image") : "/no-photo.png"}
                          alt={name}
                          className="w-4 h-4 rounded-full object-cover"
                        />
                        <span>{name}</span>
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => handleRemoveCollaborator(cid)}
                          className="ml-0.5 hover:bg-blue-200 rounded-full p-0.5 transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <Select
                value={null}
                onValueChange={handleAddCollaborator}
                disabled={isSubmitting}
              >
                <SelectTrigger className="w-full text-sm">
                  <SelectValue placeholder="Tambah rekan tim..." />
                </SelectTrigger>
                <SelectContent>
                  {users
                    .filter((u) => !collaborators.includes(u.id))
                    .map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        <div className="flex items-center gap-2">
                          <img
                            src={
                              u.image
                                ? getDirectMediaUrl(u.image, "image")
                                : "/no-photo.png"
                            }
                            alt={u.name}
                            className="w-5 h-5 rounded-full bg-slate-100 object-cover"
                          />
                          <span className="font-medium">{u.name}</span>
                          {u.username && (
                            <span className="text-[10px] text-slate-400">
                              (@{u.username})
                            </span>
                          )}
                        </div>
                      </SelectItem>
                    ))}
                  {users.filter((u) => !collaborators.includes(u.id)).length === 0 && (
                    <div className="p-2 text-xs text-center text-slate-400">
                      Tidak ada pengguna lain.
                    </div>
                  )}
                </SelectContent>
              </Select>
            </div>
          )}
        </form>

        {/* Footer with Upload Progress */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 shrink-0 space-y-2.5">
          {isSubmitting && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                <span className="truncate">{uploadPhase || "Menyimpan..."}</span>
                {uploadProgress > 0 && uploadProgress < 100 && (
                  <span>{uploadProgress}%</span>
                )}
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-200"
                  style={{
                    width: `${uploadProgress > 0 ? uploadProgress : 25}%`,
                  }}
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSubmitting}
              onClick={() => onOpenChange(false)}
              className="rounded-xl px-4"
            >
              Batal
            </Button>
            <Button
              type="submit"
              form="edit-post-form"
              size="sm"
              disabled={
                isSubmitting ||
                (!isCurrentApprovedLocked && mediaType === "image" && imageItems.length === 0) ||
                (!isCurrentApprovedLocked && mediaType === "scratch" && !isScratchValid)
              }
              className="rounded-xl px-5 bg-blue-600 hover:bg-blue-700 text-white font-bold"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                  Menyimpan...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
                  Simpan Perubahan
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
