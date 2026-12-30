#pragma once
// Minimalny dekompresor zlib/DEFLATE (RFC 1950/1951) dla testów: niezależny od
// miniz, żeby sprawdzać strumień z urządzenia tak, jak robi to telefon.
#include <stdint.h>

#include <stdexcept>
#include <string>
#include <vector>

namespace testutil {

class Inflater {
 public:
  explicit Inflater(const std::vector<uint8_t>& in) : in_(in) {}

  std::string run() {
    if (in_.size() < 6 || ((in_[0] << 8) | in_[1]) % 31 != 0) throw std::runtime_error("zlib header");
    pos_ = 2;
    bool last = false;
    while (!last) {
      last = bits(1);
      const int type = bits(2);
      if (type == 0) stored();
      else if (type == 1) fixedBlock();
      else if (type == 2) dynamicBlock();
      else throw std::runtime_error("block type");
    }
    return out_;
  }

 private:
  struct Huffman {
    int count[16] = {0};
    std::vector<int> symbol;
    void build(const int* lengths, int n) {
      for (int& c : count) c = 0;
      for (int i = 0; i < n; i++) count[lengths[i]]++;
      int offs[16] = {0};
      for (int i = 1; i < 15; i++) offs[i + 1] = offs[i] + count[i];
      symbol.assign(n, 0);
      for (int i = 0; i < n; i++)
        if (lengths[i]) symbol[offs[lengths[i]]++] = i;
      count[0] = 0;
    }
  };

  int bits(int need) {
    while (bitCount_ < need) {
      if (pos_ >= in_.size()) throw std::runtime_error("koniec danych");
      bitBuf_ |= static_cast<uint32_t>(in_[pos_++]) << bitCount_;
      bitCount_ += 8;
    }
    const int v = static_cast<int>(bitBuf_ & ((1u << need) - 1));
    bitBuf_ >>= need;
    bitCount_ -= need;
    return v;
  }
  int decode(const Huffman& h) {
    int code = 0, first = 0, index = 0;
    for (int len = 1; len <= 15; len++) {
      code |= bits(1);
      const int count = h.count[len];
      if (code - count < first) return h.symbol[index + (code - first)];
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw std::runtime_error("kod Huffmana");
  }
  void stored() {
    bitBuf_ = 0;
    bitCount_ = 0;
    if (pos_ + 4 > in_.size()) throw std::runtime_error("stored");
    const size_t len = in_[pos_] | (in_[pos_ + 1] << 8);
    pos_ += 4;
    if (pos_ + len > in_.size()) throw std::runtime_error("stored");
    out_.append(reinterpret_cast<const char*>(in_.data() + pos_), len);
    pos_ += len;
  }
  void codes(const Huffman& lit, const Huffman& dist) {
    static const int lens[] = {3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258};
    static const int lext[] = {0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0};
    static const int dists[] = {1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577};
    static const int dext[] = {0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13};
    for (;;) {
      int s = decode(lit);
      if (s == 256) return;
      if (s < 256) {
        out_ += static_cast<char>(s);
        continue;
      }
      s -= 257;
      if (s >= 29) throw std::runtime_error("length");
      const int len = lens[s] + bits(lext[s]);
      const int d = decode(dist);
      if (d >= 30) throw std::runtime_error("distance");
      const size_t back = dists[d] + bits(dext[d]);
      if (back > out_.size()) throw std::runtime_error("distance");
      for (int i = 0; i < len; i++) out_ += out_[out_.size() - back];
    }
  }
  void fixedBlock() {
    int l[288], d[30];
    for (int i = 0; i < 288; i++) l[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
    for (int& v : d) v = 5;
    Huffman lit, dist;
    lit.build(l, 288);
    dist.build(d, 30);
    codes(lit, dist);
  }
  void dynamicBlock() {
    static const int order[] = {16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15};
    const int nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
    int l[320] = {0};
    for (int i = 0; i < ncode; i++) l[order[i]] = bits(3);
    Huffman lit, dist;
    lit.build(l, 19);
    int lengths[320] = {0};
    for (int i = 0; i < nlen + ndist;) {
      const int s = decode(lit);
      if (s < 16) {
        lengths[i++] = s;
        continue;
      }
      int prev = 0, rep;
      if (s == 16) {
        if (i == 0) throw std::runtime_error("repeat");
        prev = lengths[i - 1];
        rep = 3 + bits(2);
      } else {
        rep = s == 17 ? 3 + bits(3) : 11 + bits(7);
      }
      if (i + rep > nlen + ndist) throw std::runtime_error("repeat");
      while (rep--) lengths[i++] = prev;
    }
    lit.build(lengths, nlen);
    dist.build(lengths + nlen, ndist);
    codes(lit, dist);
  }

  const std::vector<uint8_t>& in_;
  size_t pos_ = 0;
  uint32_t bitBuf_ = 0;
  int bitCount_ = 0;
  std::string out_;
};

}  // namespace testutil
