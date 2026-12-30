#pragma once
// stat() na atrapie karty SD ("/sd/<nazwa>"), pod inną nazwą niż w MinGW.
#include "../SD.h"

#undef stat
#undef S_ISDIR
#define stat sz_fake_stat
#define S_ISDIR(mode) ((mode) == 2)

struct stat {
  int st_mode;
  long st_size;
};
inline int stat(const char* path, struct stat* out) {
  const std::string p = path;
  if (!fake::card.present || p.compare(0, 3, "/sd") != 0) return -1;
  const auto it = fake::card.files.find(p.substr(3));
  if (it == fake::card.files.end()) return -1;
  out->st_mode = 1;
  out->st_size = static_cast<long>(it->second->size());
  return 0;
}
