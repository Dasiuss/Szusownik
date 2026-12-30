#pragma once
// Katalog atrapy karty SD. Nazwy przemapowane makrami, żeby nie kolidowały
// z prawdziwym dirent.h MinGW. readdir zwraca same nazwy, bez ukośnika.
#include <iterator>

#include "SD.h"

#define DT_REG 1
#define DT_DIR 2
#define DIR sz_fake_DIR
#define dirent sz_fake_dirent
#define opendir sz_fake_opendir
#define readdir sz_fake_readdir
#define closedir sz_fake_closedir

struct dirent {
  unsigned char d_type;
  char d_name[256];
};
struct DIR {
  size_t index = 0;
  struct dirent entry;
};
inline DIR* opendir(const char* path) {
  return fake::card.present && std::string(path) == "/sd" ? new DIR() : nullptr;
}
inline struct dirent* readdir(DIR* dir) {
  if (dir->index >= fake::card.files.size()) return nullptr;
  const auto it = std::next(fake::card.files.begin(), static_cast<long>(dir->index++));
  dir->entry.d_type = DT_REG;
  snprintf(dir->entry.d_name, sizeof(dir->entry.d_name), "%s", it->first.c_str() + 1);
  return &dir->entry;
}
inline void closedir(DIR* dir) { delete dir; }
