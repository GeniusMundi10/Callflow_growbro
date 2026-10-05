# Mobile recording upload reference

Supabase official JavaScript storage reference:
- https://supabase.com/docs/reference/javascript/storage-from-createsigneduploadurl
- https://supabase.com/docs/reference/javascript/storage-from-uploadtosignedurl

Relevant behavior: `createSignedUploadUrl(path)` returns a tokenized upload URL valid for two hours; `uploadToSignedUrl(path, token, fileBody, fileOptions)` uploads without sending recording bytes through the application server. The implementation uses the equivalent REST endpoint and a direct `PUT` upload from Android.
