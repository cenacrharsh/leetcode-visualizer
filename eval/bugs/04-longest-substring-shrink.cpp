// input: s = "abba"
// expected: 2
class Solution {
public:
    int lengthOfLongestSubstring(string s) {
        unordered_map<char, int> last;
        int l = 0, best = 0;
        for (int r = 0; r < s.size(); r++) {
            if (last.count(s[r])) l = last[s[r]] + 1;
            last[s[r]] = r;
            best = max(best, r - l + 1);
        }
        return best;
    }
};
