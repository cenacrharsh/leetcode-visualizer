// input: n = 3
// expected: 0
// expect-truncated
class Solution {
public:
    int f(int n) {
        while (n > 0) n++;
        return n;
    }
};
