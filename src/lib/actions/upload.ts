"use server";

import { getDriveClient, getDriveAuth } from "@/lib/drive";
import { Readable } from "stream";
import { getDirectMediaUrl } from "@/lib/utils/media";
import { apiClient } from "@/lib/api-client";

async function getOrCreateSubfolder(drive: any, parentFolderId: string, folderName: string) {
  try {
    const response = await drive.files.list({
      q: `mimeType='application/vnd.google-apps.folder' and name='${folderName}' and '${parentFolderId}' in parents and trashed=false`,
      fields: "files(id, name)",
      spaces: "drive",
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });

    if (response.data.files && response.data.files.length > 0) {
      return response.data.files[0].id;
    }

    const folder = await drive.files.create({
      requestBody: {
        name: folderName,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentFolderId],
      },
      fields: "id",
      supportsAllDrives: true,
    });
    
    return folder.data.id;
  } catch (error) {
    console.error(`Failed to get or create folder ${folderName}:`, error);
    return parentFolderId; // Fallback to root folder
  }
}

export async function uploadToGDrive(file: File, folderName?: string) {
  const drive = getDriveClient();
  const rootFolderId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  
  if (!process.env.GOOGLE_DRIVE_CLIENT_ID || !rootFolderId) {
    console.warn("Mock upload enabled because Google Drive credentials are not set.");
    return "/no-photo.png";
  }

  let targetFolderId = rootFolderId;
  if (folderName) {
    targetFolderId = await getOrCreateSubfolder(drive, rootFolderId, folderName);
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const stream = new Readable();
  stream.push(buffer);
  stream.push(null);

  try {
    const response = await drive.files.create({
      requestBody: {
        name: file.name,
        parents: [targetFolderId],
      },
      media: {
        mimeType: file.type,
        body: stream,
      },
      fields: "id, webViewLink, webContentLink",
      supportsAllDrives: true,
    });

    const fileId = response.data.id;
    if (fileId) {
      // Rename to match its ID
      await drive.files.update({
        fileId: fileId,
        requestBody: { name: fileId },
        supportsAllDrives: true,
      });

      // Make it public so it can be viewed by anyone
      await drive.permissions.create({
        fileId: fileId,
        requestBody: {
          role: 'reader',
          type: 'anyone',
        },
        supportsAllDrives: true,
      });
      return response.data.webContentLink || response.data.webViewLink || "";
    }
    throw new Error("Failed to upload to Google Drive");
  } catch (error) {
    console.error("GDrive upload error:", error);
    throw error;
  }
}

export async function deleteFromGDrive(fileId: string) {
  try {
    const drive = getDriveClient();
    if (!process.env.GOOGLE_DRIVE_CLIENT_ID) {
      console.warn("Mock delete enabled because Google Drive credentials are not set.");
      return { success: true };
    }
    await drive.files.delete({
      fileId: fileId,
      supportsAllDrives: true,
    });
    return { success: true };
  } catch (error) {
    console.error("GDrive delete error:", error);
    return { success: false, error };
  }
}

export async function trashFromGDrive(fileId: string): Promise<{ success: boolean; error?: string }> {
  try {
    if (!fileId || !fileId.trim()) {
      return { success: false, error: "Invalid fileId" };
    }
    if (!process.env.GOOGLE_DRIVE_CLIENT_ID) {
      console.warn("Mock trash enabled because Google Drive credentials are not set.");
      return { success: true };
    }
    const drive = getDriveClient();
    await drive.files.update({
      fileId: fileId.trim(),
      requestBody: { trashed: true },
      supportsAllDrives: true,
    });
    return { success: true };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`GDrive soft-trash warning for ${fileId}:`, message);
    return { success: false, error: message || "Gagal memindahkan file ke Trash" };
  }
}

export async function uploadProfilePicture(formData: FormData) {
  try {
    const file = formData.get("image") as File;
    if (!file) {
      return { success: false, error: "No image provided" };
    }
    
    // File verification (5MB max)
    if (file.size > 5 * 1024 * 1024) {
      return { success: false, error: "Ukuran gambar tidak boleh melebihi 5MB" };
    }
    
    // 1. Upload to backend endpoint as primary source of truth
    try {
      const res = await apiClient.post("/media/profile/upload-picture", formData);
      if (res.success && (res.url || res.image)) {
        return {
          success: true,
          url: res.url || res.image,
          path: res.path,
        };
      }
    } catch (backendError: any) {
      console.warn("Backend upload-picture warning, trying fallback:", backendError.message);
    }

    // 2. Fallback to Google Drive if backend endpoint returned error
    const rawUrl = await uploadToGDrive(file, "profiles");
    const url = getDirectMediaUrl(rawUrl, "image");
    return { success: true, url };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function createDriveUploadSession(fileName: string, mimeType: string, fileSize: number, folderName?: string, clientOrigin?: string) {
  try {
    const auth = getDriveAuth();
    const token = await auth.getAccessToken();
    if (!token.token) {
      throw new Error("Gagal mendapatkan akses token Google Drive");
    }

    const drive = getDriveClient();
    const rootFolderId = process.env.GOOGLE_DRIVE_FOLDER_ID;
    let targetFolderId = rootFolderId;

    if (folderName && rootFolderId) {
      targetFolderId = await getOrCreateSubfolder(drive, rootFolderId, folderName);
    }

    const metadata = {
      name: fileName,
      parents: targetFolderId ? [targetFolderId] : [],
    };

    // Gunakan Origin dari environment atau default localhost agar Google Drive membuka akses CORS untuk browser
    const appOrigin = clientOrigin || process.env.NEXT_PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

    const response = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token.token}`,
        "Content-Type": "application/json",
        "X-Upload-Content-Type": mimeType,
        "X-Upload-Content-Length": fileSize.toString(),
        "Origin": appOrigin,
      },
      body: JSON.stringify(metadata),
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error("Gagal membuat upload session:", errText);
      throw new Error("Gagal membuat session upload");
    }

    const uploadUrl = response.headers.get("Location");
    if (!uploadUrl) {
      throw new Error("Tidak menerima URL upload dari Google Drive");
    }

    return { success: true, uploadUrl };
  } catch (error: any) {
    console.error("Session creation error:", error);
    return { success: false, error: error.message };
  }
}

export async function finalizeDriveUpload(fileId: string) {
  try {
    const drive = getDriveClient();

    // Rename file to its own ID
    await drive.files.update({
      fileId: fileId,
      requestBody: {
        name: fileId,
      },
      supportsAllDrives: true,
    });

    await drive.permissions.create({
      fileId: fileId,
      requestBody: {
        role: "reader",
        type: "anyone",
      },
      supportsAllDrives: true,
    });
    
    // Get full URL
    const file = await drive.files.get({
      fileId: fileId,
      fields: "id, webViewLink, webContentLink",
      supportsAllDrives: true,
    });

    return { 
      success: true, 
      url: file.data.webContentLink || file.data.webViewLink || "" 
    };
  } catch (error: any) {
    console.error("Finalize upload error:", error);
    return { success: false, error: error.message };
  }
}
