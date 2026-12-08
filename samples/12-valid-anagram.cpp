// input: s = "anagram", t = "nagaram"
// input: s = "rat", t = "car"
// expected: true
// expected: false
class Solution {
public:
    bool isAnagram(string s, string t) {
        if (s.size() != t.size()) return false;
        unordered_map<char, int> count;
        for (char c : s) count[c]++;
        for (char c : t) {
            if (!count.count(c)) return false;
            if (--count[c] == 0) count.erase(c);
        }
        return count.empty();
    }
};
