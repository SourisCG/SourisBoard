use super::*;
use tempfile::tempdir;

#[test]
fn saves_and_reads_image_and_video_assets() {
    let dir = tempdir().unwrap();
    let service = AssetService::new(dir.path()).unwrap();

    let img_path = service
        .save_asset("Diagram Preview.PNG", "image/png", b"png-bytes")
        .unwrap();
    assert_eq!(img_path, "assets/diagram-preview.png");

    let read_img = service.read_asset(&img_path).unwrap();
    assert_eq!(read_img.mime_type, "image/png");
    assert_eq!(read_img.bytes, b"png-bytes");

    let vid_path = service
        .save_asset("Demo Clip.mp4", "video/mp4", b"mp4-bytes")
        .unwrap();
    assert_eq!(vid_path, "assets/demo-clip.mp4");

    let read_vid = service.read_asset("./assets/demo-clip.mp4").unwrap();
    assert_eq!(read_vid.mime_type, "video/mp4");
    assert_eq!(read_vid.bytes, b"mp4-bytes");
}

#[test]
fn deduplicates_colliding_asset_names() {
    let dir = tempdir().unwrap();
    let service = AssetService::new(dir.path()).unwrap();

    let first = service
        .save_asset("photo.jpg", "image/jpeg", b"one")
        .unwrap();
    let second = service
        .save_asset("photo.jpg", "image/jpeg", b"two")
        .unwrap();

    assert_eq!(first, "assets/photo.jpg");
    assert_ne!(second, first);
    assert!(second.starts_with("assets/photo-"));
    assert!(second.ends_with(".jpg"));
}

#[test]
fn rejects_unsupported_types_and_path_traversal() {
    let dir = tempdir().unwrap();
    let service = AssetService::new(dir.path()).unwrap();

    assert!(matches!(
        service.save_asset("malware.exe", "application/octet-stream", b"x"),
        Err(AssetError::UnsupportedType { .. })
    ));
    assert!(matches!(
        service.save_asset("empty.png", "image/png", b""),
        Err(AssetError::InvalidSize { .. })
    ));
    assert!(matches!(
        service.read_asset("../secret.png"),
        Err(AssetError::InvalidName { .. })
    ));
}
