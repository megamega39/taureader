use std::borrow::Cow;

/// Backslash を forward slash に変換
#[inline]
pub fn to_forward_slash(path: &str) -> Cow<'_, str> {
    if path.contains('\\') {
        Cow::Owned(path.replace('\\', "/"))
    } else {
        Cow::Borrowed(path)
    }
}

/// Forward slash 変換 + 先頭スラッシュ除去
#[inline]
pub fn normalize(path: &str) -> String {
    to_forward_slash(path).trim_start_matches('/').to_string()
}
