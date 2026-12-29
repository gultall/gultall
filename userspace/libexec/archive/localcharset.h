#pragma once

/* Gultall uses UTF-8 paths. The hosted C locale has no codeset provider. */
static inline const char *locale_charset(void) {
    return "UTF-8";
}
