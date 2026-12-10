// input: board = [["o","a","a","n"],["e","t","a","e"],["i","h","k","r"],["i","f","l","v"]], words = ["oath","pea","eat","rain"]
// input: board = [["a","b"],["c","d"]], words = ["abcb"]
// expected: ["oath","eat"]
// expected: []
struct TrieNode {
    TrieNode* next[26] = {};
    string word;
};

class Solution {
public:
    vector<string> findWords(vector<vector<char>>& board, vector<string>& words) {
        TrieNode* root = new TrieNode();
        for (string& w : words) {
            TrieNode* node = root;
            for (char c : w) {
                if (!node->next[c - 'a']) node->next[c - 'a'] = new TrieNode();
                node = node->next[c - 'a'];
            }
            node->word = w;
        }
        vector<string> found;
        for (int r = 0; r < board.size(); r++)
            for (int c = 0; c < board[0].size(); c++) dfs(board, r, c, root, found);
        return found;
    }
    void dfs(vector<vector<char>>& board, int r, int c, TrieNode* node, vector<string>& found) {
        if (r < 0 || c < 0 || r >= board.size() || c >= board[0].size()) return;
        char ch = board[r][c];
        if (ch == '#' || !node->next[ch - 'a']) return;
        node = node->next[ch - 'a'];
        if (!node->word.empty()) {
            found.push_back(node->word);
            node->word = "";
        }
        board[r][c] = '#';
        dfs(board, r + 1, c, node, found);
        dfs(board, r - 1, c, node, found);
        dfs(board, r, c + 1, node, found);
        dfs(board, r, c - 1, node, found);
        board[r][c] = ch;
    }
};
