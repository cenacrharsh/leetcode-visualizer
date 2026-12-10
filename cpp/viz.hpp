// viz.hpp: runtime for instrumented LeetCode solutions.
// The instrumenter inserts viz::Frame / viz::Watch / viz::step() calls into the user's
// code. Every step appends one JSON line (current line + call stack + watched variables)
// to the file named by $VIZ_TRACE. Each line is flushed, so the trace survives a crash.
#pragma once
#include <bits/stdc++.h>
#include <malloc/malloc.h>
#include <pthread.h>

namespace viz {

// ---------- JSON serialization ----------
constexpr size_t kMaxItems = 200;    // per container, keeps traces small
constexpr long kVarBudget = 1500;    // elements per variable per step (a 1000x1000 dp table must not flood the trace)
inline long& budget() { static long n = kVarBudget; return n; }

inline void serString(FILE* f, const std::string& s) {
  fputc('"', f);
  for (unsigned char c : s) {
    switch (c) {
      case '"': fputs("\\\"", f); break;
      case '\\': fputs("\\\\", f); break;
      case '\n': fputs("\\n", f); break;
      case '\t': fputs("\\t", f); break;
      case '\r': fputs("\\r", f); break;
      default:
        if (c < 0x20) fprintf(f, "\\u%04x", c);
        else fputc(c, f);
    }
  }
  fputc('"', f);
}

template <class T, class = void> struct IsIterable : std::false_type {};
template <class T>
struct IsIterable<T, std::void_t<decltype(std::begin(std::declval<const T&>())),
                                 decltype(std::end(std::declval<const T&>()))>> : std::true_type {};

template <class T, class = void> struct IsAdaptor : std::false_type {};  // stack / queue / priority_queue
template <class T>
struct IsAdaptor<T, std::void_t<typename T::container_type>> : std::true_type {};

template <class A> struct AdaptorPeek : A {  // reads the protected underlying container
  static const typename A::container_type& get(const A& a) { return a.*(&AdaptorPeek::c); }
};

template <class T, class = void> struct HasKey : std::false_type {};  // map / set / multi / unordered
template <class T>
struct HasKey<T, std::void_t<typename T::key_type>> : std::true_type {};

template <class T, class = void> struct HasMapped : std::false_type {};  // map-like (key → value)
template <class T>
struct HasMapped<T, std::void_t<typename T::mapped_type>> : std::true_type {};

template <class T, class = void> struct HasHasher : std::false_type {};  // unordered_*
template <class T>
struct HasHasher<T, std::void_t<typename T::hasher>> : std::true_type {};

// Container adaptors and deques are tagged so the UI draws them as stacks / queues / heaps.
template <class T> struct SeqTag { static constexpr const char* name = "$seq"; };
template <class T, class C> struct SeqTag<std::stack<T, C>> { static constexpr const char* name = "$stack"; };
template <class T, class C> struct SeqTag<std::queue<T, C>> { static constexpr const char* name = "$queue"; };
template <class T, class C, class P> struct SeqTag<std::priority_queue<T, C, P>> { static constexpr const char* name = "$heap"; };

template <class T> struct IsDeque : std::false_type {};
template <class T, class A> struct IsDeque<std::deque<T, A>> : std::true_type {};

template <class T> struct IsPair : std::false_type {};
template <class A, class B> struct IsPair<std::pair<A, B>> : std::true_type {};

template <class T> void ser(FILE* f, const T& v);

// ---------- linked nodes (heap model) ----------
// A struct with `val` + `next` is a list node, one with `val` + `left` + `right` a tree node: LeetCode's
// ListNode / TreeNode or the user's own. A pointer to one is written as {"$ptr": "0x..."}, and every step
// also writes the nodes reachable from the watched variables ("heap").
template <class T, class = void> struct IsListNode : std::false_type {};
template <class T>
struct IsListNode<T, std::void_t<decltype(std::declval<T&>().val), decltype(std::declval<T&>().next)>> : std::true_type {};
template <class T, class = void> struct IsTreeNode : std::false_type {};
template <class T>
struct IsTreeNode<T, std::void_t<decltype(std::declval<T&>().val), decltype(std::declval<T&>().left), decltype(std::declval<T&>().right)>>
    : std::true_type {};
template <class T, class = void> struct IsGraphNode : std::false_type {};  // val + neighbors (Clone Graph's Node)
template <class T>
struct IsGraphNode<T, std::void_t<decltype(std::declval<T&>().val), decltype(std::declval<T&>().neighbors)>> : std::true_type {};
template <class T> constexpr bool kIsNode = IsListNode<T>::value || IsTreeNode<T>::value || IsGraphNode<T>::value;
template <class P> constexpr bool kNodePtr = std::is_pointer_v<P> && kIsNode<std::remove_cv_t<std::remove_pointer_t<P>>>;
// Extra links some LeetCode nodes have: Copy List with Random Pointer, Flatten a Multilevel Doubly Linked List.
#define VIZ_HAS_MEMBER(Trait, m)                                       \
  template <class T, class = void> struct Trait : std::false_type {}; \
  template <class T> struct Trait<T, std::void_t<decltype(std::declval<T&>().m)>> : std::true_type {};
VIZ_HAS_MEMBER(HasRandom, random)
VIZ_HAS_MEMBER(HasChild, child)
VIZ_HAS_MEMBER(HasPrev, prev)

// ---------- user-defined structs ----------
// The instrumenter adds `void viz_fields(viz::Fields& s) const { s.type("Edge"); s("u", u); ... }` to each struct
// in the pasted code (C++17 has no reflection). A struct value is written as {"$struct": "Edge", "f": {"u": 1, ...}};
// a pointer to one joins the heap model like a list node (tries, custom node types).
struct Fields {
  FILE* f;
  int n = 0;
  void type(const char* name) { fputs("{\"$struct\":", f); serString(f, name); fputs(",\"f\":{", f); }
  template <class T> void operator()(const char* name, const T& v) {
    if (n++) fputc(',', f);
    serString(f, name);
    fputc(':', f);
    ser(f, v);
  }
};
template <class T, class = void> struct HasFields : std::false_type {};
template <class T>
struct HasFields<T, std::void_t<decltype(std::declval<const T&>().viz_fields(std::declval<Fields&>()))>> : std::true_type {};
template <class P> constexpr bool kStructPtr =
    std::is_pointer_v<P> && !std::is_void_v<std::remove_pointer_t<P>> && HasFields<std::remove_cv_t<std::remove_pointer_t<P>>>::value;

template <class N> void printStruct(FILE* f, const void* p) {
  Fields s{f};
  static_cast<const N*>(p)->viz_fields(s);
  fputs("}}", f);
}

struct HeapRef {
  const void* p;
  void (*print)(FILE*, const void*);
};
inline std::vector<HeapRef>& heapRefs() { static std::vector<HeapRef> v; return v; }
constexpr size_t kMaxNodes = 300;

/** Only follow pointers that point at something real: the stack, or a heap block (an uninitialized pointer would crash). */
inline bool readable(const void* p) {
  if (!p) return false;
  const char* top = static_cast<const char*>(pthread_get_stackaddr_np(pthread_self()));
  const char* c = static_cast<const char*>(p);
  if (c < top && c >= top - pthread_get_stacksize_np(pthread_self())) return true;
  return malloc_zone_from_ptr(p) != nullptr;
}

template <class N> void printNode(FILE* f, const void* p) {
  const N* n = static_cast<const N*>(p);
  fputs("{\"val\":", f);
  ser(f, n->val);
  if constexpr (IsListNode<N>::value) { fputs(",\"next\":", f); ser(f, n->next); }
  if constexpr (IsTreeNode<N>::value) {
    fputs(",\"left\":", f); ser(f, n->left);
    fputs(",\"right\":", f); ser(f, n->right);
  }
  if constexpr (IsGraphNode<N>::value) { fputs(",\"neighbors\":", f); ser(f, n->neighbors); }
  if constexpr (HasPrev<N>::value) { fputs(",\"prev\":", f); ser(f, n->prev); }
  if constexpr (HasRandom<N>::value) { fputs(",\"random\":", f); ser(f, n->random); }
  if constexpr (HasChild<N>::value) { fputs(",\"child\":", f); ser(f, n->child); }
  fputc('}', f);
}

/** A pointer to a node (or user struct): {"$ptr": address}, and the node is queued for this step's heap. */
inline void serRef(FILE* f, const void* p, void (*print)(FILE*, const void*)) {
  if (!p) { fputs("null", f); return; }
  fprintf(f, "{\"$ptr\":\"%p\"", p);
  if (readable(p)) heapRefs().push_back({p, print});
  else fputs(",\"bad\":true", f);
  fputc('}', f);
}
template <class N> void serNodeRef(FILE* f, const N* n) { serRef(f, n, &printNode<N>); }

template <class It> void serRange(FILE* f, It b, It e) {
  fputc('[', f);
  size_t n = 0;
  for (; b != e; ++b, ++n) {
    if (n == kMaxItems || budget() <= 0) { fputs(n ? ",\"…\"" : "\"…\"", f); break; }
    --budget();
    if (n) fputc(',', f);
    ser(f, *b);
  }
  fputc(']', f);
}

template <class T> void ser(FILE* f, const T& v) {
  using D = std::decay_t<T>;
  if constexpr (std::is_null_pointer_v<D>) {
    fputs("null", f);
  } else if constexpr (std::is_same_v<D, bool>) {
    fputs(v ? "true" : "false", f);
  } else if constexpr (std::is_same_v<D, char>) {
    serString(f, std::string(1, v));
  } else if constexpr (std::is_integral_v<D>) {
    if constexpr (std::is_signed_v<D>) fprintf(f, "%lld", (long long)v);
    else fprintf(f, "%llu", (unsigned long long)v);
  } else if constexpr (std::is_floating_point_v<D>) {
    if (std::isfinite((double)v)) fprintf(f, "%.10g", (double)v);
    else serString(f, std::isnan((double)v) ? "NaN" : (v > 0 ? "inf" : "-inf"));
  } else if constexpr (std::is_same_v<D, std::string>) {
    serString(f, v);
  } else if constexpr (std::is_array_v<T>) {  // before the pointer checks: arrays decay to pointers
    serRange(f, std::begin(v), std::end(v));
  } else if constexpr (std::is_same_v<D, const char*> || std::is_same_v<D, char*>) {
    if (v) serString(f, v); else fputs("null", f);
  } else if constexpr (kNodePtr<D>) {
    serNodeRef(f, v);
  } else if constexpr (kIsNode<D>) {  // a node object itself, e.g. `ListNode dummy(0);`
    serNodeRef(f, &v);
  } else if constexpr (kStructPtr<D>) {
    serRef(f, v, &printStruct<std::remove_cv_t<std::remove_pointer_t<D>>>);
  } else if constexpr (std::is_pointer_v<D>) {
    if (v) fprintf(f, "\"%p\"", (const void*)v); else fputs("null", f);
  } else if constexpr (std::is_same_v<D, std::vector<bool>>) {
    fputc('[', f);
    for (size_t i = 0; i < v.size() && i < kMaxItems; ++i) fputs(i ? (v[i] ? ",true" : ",false") : (v[i] ? "true" : "false"), f);
    fputc(']', f);
  } else if constexpr (IsPair<D>::value) {
    fputc('[', f); ser(f, v.first); fputc(',', f); ser(f, v.second); fputc(']', f);
  } else if constexpr (HasKey<D>::value) {
    // Tagged, so the UI can tell {"$map": [[k, v], ...]} / {"$set": [...]} apart from arrays.
    fputs(HasMapped<D>::value ? "{\"$map\":" : "{\"$set\":", f);
    serRange(f, v.begin(), v.end());
    fputs(HasHasher<D>::value ? ",\"unordered\":true}" : "}", f);
  } else if constexpr (IsAdaptor<D>::value) {
    fprintf(f, "{\"%s\":", SeqTag<D>::name);  // stack: bottom→top, queue: front→back, heap: array order
    const auto& c = AdaptorPeek<D>::get(v);
    serRange(f, c.begin(), c.end());
    fputc('}', f);
  } else if constexpr (IsDeque<D>::value) {
    fputs("{\"$deque\":", f);
    serRange(f, v.begin(), v.end());
    fputc('}', f);
  } else if constexpr (IsIterable<D>::value) {
    serRange(f, std::begin(v), std::end(v));
  } else if constexpr (HasFields<D>::value) {
    printStruct<D>(f, &v);
  } else {
    fputs("\"‹unprintable›\"", f);
  }
}

// ---------- call stack + watched variables ----------
struct Var {
  const char* name;
  const char* type;
  const void* ptr;
  void (*print)(FILE*, const void*);
};
struct FrameRec {
  const char* fn;
  long id;  // unique per call, so the UI can build the recursion tree
  std::vector<Var> vars;
};

inline std::vector<FrameRec>& frames() { static std::vector<FrameRec> f; return f; }
inline FILE*& out() { static FILE* f = nullptr; return f; }
inline long& stepCount() { static long n = 0; return n; }
inline long& stepCap() { static long n = 10000; return n; }
inline long& callCount() { static long n = 0; return n; }

template <class T> void printVar(FILE* f, const void* p) { ser(f, *static_cast<const T*>(p)); }

struct Frame {
  explicit Frame(const char* fn) { frames().push_back({fn, ++callCount(), {}}); }
  ~Frame() { frames().pop_back(); }
};

struct Watch {
  bool active;
  template <class T> Watch(const char* name, const char* type, const T& v) : active(!frames().empty()) {
    if (active) frames().back().vars.push_back({name, type, &v, &printVar<T>});
  }
  ~Watch() {
    if (active && !frames().empty() && !frames().back().vars.empty()) frames().back().vars.pop_back();
  }
};

// ---------- read tracking ----------
// `arr[i]` is instrumented as `arr[viz::ix("arr", i)]` (and `grid[i][j]` as `grid[viz::ixr(i)][viz::jx("grid", j)]`,
// `m.count(k)` as `m.count(viz::ix("m", k))`): each access is logged and written with the next step, so the UI can
// show which cells / keys a statement read (writes come from comparing values between steps).
struct Access {
  const char* name;
  std::string key;  // JSON: an index, a [row, col] pair, or a map key
};
inline std::vector<Access>& accesses() { static std::vector<Access> v; return v; }
inline std::vector<long long>& pendingRows() { static std::vector<long long> v; return v; }
constexpr size_t kMaxAccesses = 64;  // per step

template <class K> std::string keyJson(const K& k) {
  if constexpr (std::is_integral_v<K> && !std::is_same_v<K, bool> && !std::is_same_v<K, char>) {
    return std::to_string((long long)k);
  } else {
    char* buf = nullptr;
    size_t len = 0;
    FILE* m = open_memstream(&buf, &len);
    budget() = 50;
    ser(m, k);
    fclose(m);
    std::string out(buf, len);
    free(buf);
    heapRefs().clear();  // a node pointer key must not leak into the next step's heap
    return out;
  }
}

/** A 1D index or a map/set key, logged and returned unchanged. */
template <class K> K&& ix(const char* name, K&& k) {
  if (accesses().size() < kMaxAccesses) accesses().push_back({name, keyJson(std::decay_t<K>(k))});
  return std::forward<K>(k);
}
/** The row of `grid[row][col]`: remembered until the column arrives (C++17 evaluates `a` before `b` in `a[b]`). */
template <class K> K&& ixr(K&& k) {
  pendingRows().push_back(std::is_integral_v<std::decay_t<K>> ? (long long)k : -1);
  return std::forward<K>(k);
}
template <class K> K&& jx(const char* name, K&& k) {
  long long row = -1;
  if (!pendingRows().empty()) { row = pendingRows().back(); pendingRows().pop_back(); }
  if (accesses().size() < kMaxAccesses && std::is_integral_v<std::decay_t<K>>) {
    accesses().push_back({name, "[" + std::to_string(row) + "," + std::to_string((long long)k) + "]"});
  }
  return std::forward<K>(k);
}

/** One step: the line, the call stack with every watched variable, and the reachable nodes.
    `ret` (if given) writes the value the innermost call is returning at this step. */
inline void stepWith(int line, const std::function<void(FILE*)>& ret) {
  FILE* f = out();
  if (!f) return;
  if (++stepCount() > stepCap()) {
    fputs("{\"truncated\":true}\n", f);
    fflush(f);
    std::_Exit(0);
  }
  fprintf(f, "{\"line\":%d,", line);
  if (ret) {
    fputs("\"ret\":", f);
    budget() = kVarBudget;
    ret(f);
    fputc(',', f);
  }
  if (!accesses().empty()) {
    fputs("\"acc\":[", f);
    for (size_t i = 0; i < accesses().size(); ++i) {
      if (i) fputc(',', f);
      fputc('[', f); serString(f, accesses()[i].name); fputc(',', f); fputs(accesses()[i].key.c_str(), f); fputc(']', f);
    }
    fputs("],", f);
    accesses().clear();
  }
  fputs("\"stack\":[", f);
  const auto& fs = frames();
  for (size_t i = 0; i < fs.size(); ++i) {
    if (i) fputc(',', f);
    fputs("{\"fn\":", f); serString(f, fs[i].fn); fprintf(f, ",\"id\":%ld,\"vars\":[", fs[i].id);
    for (size_t j = 0; j < fs[i].vars.size(); ++j) {
      const Var& v = fs[i].vars[j];
      if (j) fputc(',', f);
      fputs("{\"n\":", f); serString(f, v.name);
      fputs(",\"t\":", f); serString(f, v.type);
      fputs(",\"v\":", f);
      budget() = kVarBudget;
      v.print(f, v.ptr);
      fputc('}', f);
    }
    fputs("]}", f);
  }
  fputc(']', f);
  // Nodes reachable from the variables written above (printing a node queues its `next`).
  auto& refs = heapRefs();
  if (!refs.empty()) {
    fputs(",\"heap\":{", f);
    std::vector<const void*> seen;
    for (size_t i = 0; i < refs.size() && seen.size() < kMaxNodes; ++i) {
      HeapRef r = refs[i];
      if (std::find(seen.begin(), seen.end(), r.p) != seen.end()) continue;
      if (!seen.empty()) fputc(',', f);
      seen.push_back(r.p);
      fprintf(f, "\"%p\":", r.p);
      budget() = kVarBudget;
      r.print(f, r.p);
    }
    fputc('}', f);
    refs.clear();
  }
  fputs("}\n", f);
  fflush(f);
}

inline void step(int line) { stepWith(line, nullptr); }

/** `return expr;` becomes `return viz::ret(line, (expr));`: records the value, then returns it unchanged. */
template <class T> T&& ret(int line, T&& v) {
  stepWith(line, [&](FILE* f) { ser(f, v); });
  return std::forward<T>(v);
}

// ---------- harness hooks ----------
inline void begin() {
  const char* path = std::getenv("VIZ_TRACE");
  if (path) out() = std::fopen(path, "w");
  if (const char* cap = std::getenv("VIZ_STEP_CAP")) stepCap() = std::atol(cap);
}

/** A returned value as LeetCode prints it: a list becomes [1,2,3], a tree its level order [1,null,2,3]. */
template <class T> void serResult(FILE* f, const T& v) {
  budget() = kVarBudget;
  using D = std::decay_t<T>;
  if constexpr (kNodePtr<D> && IsTreeNode<std::remove_cv_t<std::remove_pointer_t<D>>>::value) {
    std::vector<D> order{v};  // level order, nulls included
    std::vector<const void*> seen;
    for (size_t i = 0; i < order.size() && order.size() < 2000; ++i) {
      auto n = order[i];
      if (!n || !readable(n) || std::find(seen.begin(), seen.end(), n) != seen.end()) { order[i] = nullptr; continue; }
      seen.push_back(n);
      order.push_back(n->left);
      order.push_back(n->right);
    }
    size_t last = order.size();
    while (last > 0 && !order[last - 1]) --last;  // LeetCode drops trailing nulls
    fputc('[', f);
    for (size_t i = 0; i < last; ++i) {
      if (i) fputc(',', f);
      if (order[i]) ser(f, order[i]->val); else fputs("null", f);
    }
    fputc(']', f);
  } else if constexpr (kNodePtr<D> && IsGraphNode<std::remove_cv_t<std::remove_pointer_t<D>>>::value) {
    // LeetCode's graph output: the neighbor values of every reachable node, ordered by node value
    std::vector<D> nodes;
    if (v && readable(v)) nodes.push_back(v);
    for (size_t i = 0; i < nodes.size() && nodes.size() < 1000; ++i) {
      for (auto nb : nodes[i]->neighbors) {
        if (nb && readable(nb) && std::find(nodes.begin(), nodes.end(), nb) == nodes.end()) nodes.push_back(nb);
      }
    }
    std::sort(nodes.begin(), nodes.end(), [](D a, D b) { return a->val < b->val; });
    fputc('[', f);
    for (size_t i = 0; i < nodes.size(); ++i) {
      if (i) fputc(',', f);
      fputc('[', f);
      for (size_t j = 0; j < nodes[i]->neighbors.size(); ++j) {
        if (j) fputc(',', f);
        ser(f, nodes[i]->neighbors[j] ? nodes[i]->neighbors[j]->val : 0);
      }
      fputc(']', f);
    }
    fputc(']', f);
  } else if constexpr (kNodePtr<D> && HasRandom<std::remove_cv_t<std::remove_pointer_t<D>>>::value) {
    // Copy List with Random Pointer: [[val, index of random or null], ...]
    std::vector<D> nodes;
    for (auto n = v; n && readable(n) && std::find(nodes.begin(), nodes.end(), n) == nodes.end() && nodes.size() < 1000; n = n->next) nodes.push_back(n);
    fputc('[', f);
    for (size_t i = 0; i < nodes.size(); ++i) {
      if (i) fputc(',', f);
      fputc('[', f);
      ser(f, nodes[i]->val);
      auto at = std::find(nodes.begin(), nodes.end(), nodes[i]->random);
      if (nodes[i]->random && at != nodes.end()) fprintf(f, ",%ld]", (long)(at - nodes.begin()));
      else fputs(",null]", f);
    }
    fputc(']', f);
  } else if constexpr (kNodePtr<D>) {
    fputc('[', f);
    std::vector<const void*> seen;
    for (auto n = v; n && readable(n) && std::find(seen.begin(), seen.end(), n) == seen.end() && seen.size() < 1000; n = n->next) {
      if (!seen.empty()) fputc(',', f);
      seen.push_back(n);
      ser(f, n->val);
    }
    fputc(']', f);
  } else {
    ser(f, v);
  }
  heapRefs().clear();
}

template <class T> void result(const T& v) {
  FILE* f = out();
  if (!f) return;
  fputs("{\"result\":", f); serResult(f, v); fputs("}\n", f);
  fflush(f);
}

// Design problems (MinStack, LRUCache, ...): one output per operation, like LeetCode's [null, null, -3, ...].
template <class T> void out(const T& v) {
  FILE* f = viz::out();
  if (!f) return;
  fputs("{\"out\":", f); serResult(f, v); fputs("}\n", f);
  fflush(f);
}
inline void outVoid() {
  if (FILE* f = viz::out()) { fputs("{\"out\":null}\n", f); fflush(f); }
}
inline void outDone() {
  if (FILE* f = viz::out()) { fputs("{\"outDone\":true}\n", f); fflush(f); }
}

}  // namespace viz

// `delete` doesn't free during a run: the memory is never reused or overwritten, so a pointer to a
// deleted node can still be drawn instead of crashing the visualizer. (Runs are short; the leak is fine.)
void operator delete(void*) noexcept {}
void operator delete(void*, std::size_t) noexcept {}
void operator delete[](void*) noexcept {}
void operator delete[](void*, std::size_t) noexcept {}

// LeetCode's predefined types, unless the pasted code defines them itself.
#ifndef VIZ_USER_LISTNODE
struct ListNode {
  int val;
  ListNode* next;
  ListNode() : val(0), next(nullptr) {}
  ListNode(int x) : val(x), next(nullptr) {}
  ListNode(int x, ListNode* next) : val(x), next(next) {}
};
#endif
#ifndef VIZ_USER_TREENODE
struct TreeNode {
  int val;
  TreeNode* left;
  TreeNode* right;
  TreeNode() : val(0), left(nullptr), right(nullptr) {}
  TreeNode(int x) : val(x), left(nullptr), right(nullptr) {}
  TreeNode(int x, TreeNode* left, TreeNode* right) : val(x), left(left), right(right) {}
};
#endif

// Clone Graph's Node, only when the pasted code uses `Node` without defining it (the name is too common to always add).
#ifdef VIZ_DEFINE_GRAPH_NODE
class Node {
 public:
  int val;
  std::vector<Node*> neighbors;
  Node() : val(0) {}
  Node(int v) : val(v) {}
  Node(int v, std::vector<Node*> nb) : val(v), neighbors(nb) {}
};
#endif
// Copy List with Random Pointer's Node (when the code uses `->random`).
#ifdef VIZ_DEFINE_RANDOM_NODE
class Node {
 public:
  int val;
  Node* next;
  Node* random;
  Node(int v) : val(v), next(nullptr), random(nullptr) {}
};
#endif
// Flatten a Multilevel Doubly Linked List's Node (when the code uses `->child`).
#ifdef VIZ_DEFINE_MULTILEVEL_NODE
class Node {
 public:
  int val;
  Node* prev;
  Node* next;
  Node* child;
};
#endif

using namespace std;
