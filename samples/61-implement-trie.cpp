// input: ["Trie","insert","search","search","startsWith","insert","search"]
// input: [[],["apple"],["apple"],["app"],["app"],["app"],["app"]]
// expected: [null,null,true,false,true,null,true]
struct TrieNode {
    TrieNode* children[26] = {};
    bool isEnd = false;
};

class Trie {
    TrieNode* root;
public:
    Trie() { root = new TrieNode(); }
    void insert(string word) {
        TrieNode* node = root;
        for (char c : word) {
            int i = c - 'a';
            if (!node->children[i]) node->children[i] = new TrieNode();
            node = node->children[i];
        }
        node->isEnd = true;
    }
    bool search(string word) {
        TrieNode* node = walk(word);
        return node && node->isEnd;
    }
    bool startsWith(string prefix) { return walk(prefix) != nullptr; }
private:
    TrieNode* walk(const string& s) {
        TrieNode* node = root;
        for (char c : s) {
            node = node->children[c - 'a'];
            if (!node) return nullptr;
        }
        return node;
    }
};
